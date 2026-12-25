'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {unwrapMessage}=require('../utils/common');
const {safeCard}=require('./chat-actions');
const bare=j=>String(j||'').replace(/:\d+@/,'@');
const norm=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
// Ecuador es la región predeterminada del propietario; no inferir otro país.
const phone=s=>{
 const value=String(s||'').trim().replace(/[\s()-]/g,'');
 if(/^\+[1-9]\d{7,14}$/.test(value))return value.slice(1);
 if(/^00[1-9]\d{7,14}$/.test(value))return value.slice(2);
 if(/^09\d{8}$/.test(value)||/^0[2-7]\d{7}$/.test(value))return '593'+value.slice(1);
 if(/^593\d{8,9}$/.test(value))return value;
 return null;
};
const pending=new Map();
const peerPending=new Map(),peerRecent=new Map();let peerGlobal=[];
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
 const peer=peerPending.get(quoteId(message));
 if(adminAuthorized&&peer?.group===bare(chatId)&&peer.expiresAt>now)return /^(?:ok(?:\s+\+?[\d ()-]+)?|okay|si|confirmo|no|no quiero|cancelar|cancela)[.! ]*$/.test(norm(text));
 if(!p||p.expiresAt<=now||p.id!==quoteId(message))return false;
 return /^(?:ok|okay|si|confirmo|no|no quiero|cancelar|cancela)[.! ]*$/.test(norm(text));
}
async function handleContactApproval({message,text,sock,chatId,owner,reply,registerSent=()=>{},canSend=async()=>true,adminAuthorized=false,now=Date.now()}){
 const current=bare(chatId);
 const peer=peerPending.get(quoteId(message));
 if(adminAuthorized&&peer?.group===current&&isContactConfirmation({message,text,sock,chatId,adminAuthorized,now})){
   if(/^(?:no|cancel)/.test(norm(text))){
    peerPending.delete(quoteId(message));await reply('Solicitud rechazada. No se compartió ningún contacto.');return true;
   }
   const supplied=String(text||'').match(/^ok\s+(\+?[\d ()-]+)[.! ]*$/i);
   const number=peer.number||phone(supplied?.[1]);
   const card=safeCard(peer.name,number);
   if(!card){await reply('No consta un número autorizado. Cita la solicitud original y responde OK +código de país y número (o un número local de Ecuador), solo si tienes consentimiento para compartir ese contacto.');return true;}
   peerPending.delete(quoteId(message));
   if(!await canSend(peer.requester)){await reply('El destinatario ya no está habilitado. No compartí el contacto.');return true;}
   try{
    const result=await sock.sendMessage(peer.requester,{contacts:card});
    if(!result?.key?.id)throw Error('No confirmado');
    registerSent(peer.requester,result.key.id,'contact');
    await reply('✅ WhatsApp aceptó la tarjeta autorizada para '+peer.requester+'.');
   }catch{await reply('El envío no se pudo confirmar. No lo repetiré automáticamente.');}
   return true;
 }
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

async function requestContactFromPeer({action,chatId,message,sock,resolveOwnerDestination,registerSent=()=>{},reply,now=Date.now()}){
 if(!['contact-request','contact-request-followup'].includes(action?.type))return false;
 if(!/^\d+@(?:s\.whatsapp\.net|lid)$/.test(bare(chatId))||message?.key?.fromMe||isSelf(sock,chatId))return false;
 if(action.type==='contact-request-followup'){
   const active=[...peerPending.values()].some(p=>p.requester===chatId&&p.expiresAt>now);
   await reply(active?'Ya solicité la autorización al propietario. Espera su decisión.':'Indica qué contacto quieres solicitar para pedir autorización al propietario.');return true;
 }
 const name=String(action.name||'').trim(),reason=String(action.reason||'').replace(/[\r\n]+/g,' ').slice(0,200);
 if(!name||name.length>80||/[\r\n:;\\]/.test(name)){await reply('Indica el nombre del contacto que solicitas.');return true;}
 peerGlobal=peerGlobal.filter(t=>now-t<600000);
 for(const [id,p] of peerPending)if(p.expiresAt<=now)peerPending.delete(id);
 if(peerGlobal.length>=6||peerPending.size>=20||now-(peerRecent.get(chatId)||0)<600000){
  await reply('Ya hay una solicitud reciente o el sistema está ocupado. Espera la autorización.');return true;
 }
 const dest=await resolveOwnerDestination?.(sock);
 if(!dest||!/^\d+(?:-\d+)?@g\.us$/.test(dest)){await reply('No puedo solicitar la autorización al propietario en este momento.');return true;}
 if(peerGlobal.length>=6||peerPending.size>=20||now-(peerRecent.get(chatId)||0)<600000){await reply('Ya hay una solicitud reciente. Espera la autorización.');return true;}
 peerRecent.set(chatId,now);if(peerRecent.size>256)peerRecent.delete(peerRecent.keys().next().value);peerGlobal.push(now);
 const number=numberFor(name,aliases().contactos).number;
 try{
   const sent=await sock.sendMessage(dest,{text:'🔐 *Solicitud de contacto*\nSolicitante: '+chatId+'\nContacto solicitado: '+name+'\nMotivo: '+(reason||'No indicado')+'\n'+(number?'Tarjeta propuesta: +'+number+'\nResponde OK citando este mensaje para autorizar.':'No tengo un número previamente autorizado. Cita este mensaje y responde OK +código de país y número, o un número local de Ecuador, para proporcionar y autorizar ese contacto.')+'\nResponde NO para rechazar. Autoriza solo si tienes permiso de compartir ese número. Caduca en cinco minutos.'});
   if(!sent?.key?.id)throw Error('No confirmado');
   peerPending.set(sent.key.id,{group:dest,requester:chatId,name,number,expiresAt:now+5*60_000});
   registerSent(dest,sent.key.id,'text');
   await reply('Envié la solicitud al propietario. No compartiré el contacto sin su autorización.');
 }catch{await reply('No pude confirmar la solicitud al propietario. No la repetiré automáticamente.');}
 return true;
}
module.exports={parseContactIntent,isContactConfirmation,handleContactApproval,requestContactFromPeer};
