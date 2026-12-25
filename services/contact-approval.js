'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {unwrapMessage}=require('../utils/common');
const {safeCard}=require('./chat-actions');
const bare=j=>String(j||'').replace(/:\d+@/,'@');
const norm=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const phone=s=>{const p=String(s||'').replace(/[+\s()-]/g,'');return /^\d{8,15}$/.test(p)?p:null;};
const pending=new Map();
function isSelf(sock,jid){
 return /^\d+@(?:s\.whatsapp\.net|lid)$/.test(bare(jid))&&[sock?.user?.id,sock?.user?.lid].filter(Boolean).map(bare).includes(bare(jid));
}
function aliases(){
 try{return JSON.parse(fs.readFileSync(path.join(__dirname,'../config/contactos-autorizados.local.json'),'utf8'))||{};}catch{return {};}
}
function numberFor(value,map){
 const text=String(value||'').trim();
 const number=phone(text)||phone(text.match(/\(([^)]+)\)$/)?.[1]);
 if(number)return {name:text.replace(/\s*\([^)]+\)$/,'').trim(),number};
 const match=Object.entries(map||{}).find(([name])=>norm(name)===norm(text));
 if(match&&typeof match[1]==='string'&&phone(match[1]))return {name:match[0],number:phone(match[1])};
 return {name:text,number:null};
}
function parseContactIntent(value){
 const text=String(value||'').trim().replace(/^(?:@?nexus)\s*[, :]\s*/i,'');
 const match=text.match(/^(?:(?:quiero|necesito)\s+)?(?:enviar?|env[ií]a|compartir|comparte|mandar|manda)\s+(?:(?:el|la|una)\s+)?(?:tarjeta\s+de\s+)?contacto\s+(?:de\s+)?([\s\S]*)$/i);
 if(!match)return null;
 const body=match[1].trim();
 if(body.includes('|')){
   const [name,number,to,reason]=body.split('|').map(v=>v.trim());
   return {contact:name,number,to,reason};
 }
 const natural=body.match(/^(.+?)\s+a\s+(.+?)\s+por\s+(.+)$/i);
 return natural?{contact:natural[1],to:natural[2],reason:natural[3]}:{};
}
function quoteId(message){
 return unwrapMessage(message?.message)?.extendedTextMessage?.contextInfo?.stanzaId||null;
}
function isContactConfirmation({message,text,sock,chatId,adminAuthorized=false,now=Date.now()}){
 if(!message?.key?.fromMe||!(isSelf(sock,chatId)||adminAuthorized))return false;
 const p=pending.get(bare(chatId));
 if(!p||p.expiresAt<=now||p.id!==quoteId(message))return false;
 return /^(?:ok|okay|si|confirmo|no|no quiero|cancelar|cancela)[.! ]*$/.test(norm(text));
}
async function handleContactApproval({message,text,sock,chatId,owner,reply,registerSent=()=>{},canSend=async()=>true,adminAuthorized=false,now=Date.now()}){
 const current=bare(chatId);
 if(isContactConfirmation({message,text,sock,chatId,adminAuthorized,now})){
   const p=pending.get(current);
   pending.delete(current); // consumo atómico en el proceso, antes de cualquier await.
   if(/^(?:no|cancel)/.test(norm(text))){await reply('Solicitud de contacto cancelada. No envié nada.');return true;}
   if(!await canSend(p.to)){await reply('No se pudo compartir: el destinatario está silenciado o no habilitado.');return true;}
   try{
     const sent=await sock.sendMessage(p.to,{contacts:p.card});
     if(!sent?.key?.id)throw Error('No confirmado');
     registerSent(p.to,sent.key.id,'contact');
     await reply('✅ WhatsApp aceptó el envío de la tarjeta autorizada a '+p.to.split('@')[0]+'.');
   }catch{await reply('No pude confirmar el envío. No lo repetiré automáticamente.');}
   return true;
 }
 const intent=parseContactIntent(text);
 if(!intent)return false;
 if(!owner||!message?.key?.fromMe||!(isSelf(sock,chatId)||adminAuthorized)){await reply('Esta acción solo se prepara desde tu chat personal con Nexus; requiere tu confirmación concreta.');return true;}
 const a=aliases();
 const contact=numberFor(intent.contact,a.contactos);
 const destination=numberFor(intent.to,a.destinatarios);
 if(intent.number&&phone(intent.number))contact.number=phone(intent.number);
 const name=contact.name||'';
 const reason=String(intent.reason||'').trim().slice(0,200);
 const card=safeCard(name,contact.number);
 if(!card||!destination.number||!reason){
   await reply('Indica dos números y el motivo si los nombres no están en tu lista privada autorizada. Ejemplo: «envía contacto Ana | +593000000000 | +593111111111 | motivo». No busco tu agenda.');
   return true;
 }
 const to=destination.number+'@s.whatsapp.net';
 if(ownNumberEquals(sock,to)||to===contact.number+'@s.whatsapp.net'){await reply('Indica un destinatario distinto de ti y del contacto que compartes.');return true;}
 if(!await canSend(to)){await reply('El destinatario no está habilitado para esta acción.');return true;}
 const response=await reply('🔐 *Confirmar tarjeta de contacto*\nContacto: '+name+' (+'+contact.number+')\nDestinatario: '+destination.name+' (+'+destination.number+')\nMotivo: '+reason+'\nResponde OK citando este mensaje únicamente si tienes permiso de esa persona para compartir su número. Responde NO para cancelar. Caduca en cinco minutos.');
 if(response?.key?.id)pending.set(current,{id:response.key.id,to,card,expiresAt:now+5*60_000});
 return true;
}
function ownNumberEquals(sock,jid){return [sock?.user?.id,sock?.user?.lid].filter(Boolean).map(bare).includes(jid);}
module.exports={parseContactIntent,isContactConfirmation,handleContactApproval};
