'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {unwrapMessage}=require('../utils/common');
const {safeCard}=require('./chat-actions');
const {getCountries,getCountryCallingCode,parsePhoneNumberFromString}=require('libphonenumber-js');
const bare=j=>String(j||'').replace(/:\d+@/,'@');
const norm=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
// Ecuador es la región predeterminada del propietario; no inferir otro país.
const phone=s=>{
 const value=String(s||'').trim().replace(/[\s()-]/g,'');
 let number=null;
 if(/^\+[1-9]\d{7,14}$/.test(value))number=value.slice(1);
 else if(/^00[1-9]\d{7,14}$/.test(value))number=value.slice(2);
 else if(/^09\d{8}$/.test(value)||/^0[2-7]\d{7}$/.test(value))number='593'+value.slice(1);
 else if(/^593\d{8,9}$/.test(value))number=value;
 if(!number)return null;
 const parsed=parsePhoneNumberFromString('+'+number);
 return parsed?.isPossible()&&parsed.number==='+'+number?number:null;
};
const countryNames=new Intl.DisplayNames(['es'],{type:'region'});
const countries=new Map(getCountries().flatMap(code=>[[norm(countryNames.of(code)),code],[norm(code),code]]));
for(const [name,code] of Object.entries({'eeuu':'US','ee. uu.':'US','estados unidos de america':'US','reino unido':'GB','inglaterra':'GB','republica dominicana':'DO','corea del sur':'KR','corea del norte':'KP','costa de marfil':'CI'}))countries.set(name,code);
function countryCorrection(text,message){
 const ctx=unwrapMessage(message?.message)?.extendedTextMessage?.contextInfo;
 const quoted=unwrapMessage(ctx?.quotedMessage);
 const card=quoted?.contactMessage||quoted?.contactsArrayMessage?.contacts?.[0];
 if(!ctx?.stanzaId||!card)return null;
 const match=norm(text).match(/^(?:(?:no|nexus|oye nexus)[, .!]+)*(?:(?:esa|esta|la)\s+persona\s+|(?:el|este|ese)\s+contacto\s+|(?:el|este|ese)\s+numero\s+)?(?:es|proviene|pertenece|vive|corrige(?:lo)?\s+a|cambia(?:lo)?\s+a)\s+(?:(?:de|en|a)\s+)?(?:el\s+|la\s+)?([\p{L} .'-]+?)[.!? ]*$/u);
 if(!match)return null;
 const country=countries.get(match[1].trim());
 return {country,name:String(card.displayName||quoted?.contactsArrayMessage?.displayName||'').trim(),id:ctx.stanzaId};
}
function numberCountry(number){
 return parsePhoneNumberFromString('+'+String(number||''))?.country||null;
}
function nationalNumber(value,country){
 const raw=String(value||'').trim();
 if(!raw||!country)return null;
 const parsed=parsePhoneNumberFromString(raw,country);
 // El país de un número no demuestra la nacionalidad de su titular.
 if(!parsed||!parsed.isPossible()||parsed.countryCallingCode!==getCountryCallingCode(country)||parsed.country&&parsed.country!==country)return null;
 return parsed.number.slice(1);
}
// Un número incluido explícitamente en el OK tiene prioridad; nunca caer
// silenciosamente en el número anterior ante una corrección inválida.
function approvedNumber(peer,supplied){
 if(peer.country)return nationalNumber(supplied,peer.country);
 return supplied!==undefined?phone(supplied):peer.number;
}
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
   const number=approvedNumber(peer,supplied?.[1]);
   const card=safeCard(peer.name,number);
   if(!card){await reply(peer.country?'Indica un número válido para '+countryNames.of(peer.country)+' (+'+getCountryCallingCode(peer.country)+') en un OK citado.':'No consta un número autorizado. Cita la solicitud original y responde OK +código de país y número (o un número local de Ecuador), solo si tienes consentimiento para compartir ese contacto.');return true;}
   peerPending.delete(quoteId(message));
   if(!await canSend(peer.requester)){await reply('El destinatario ya no está habilitado. No compartí el contacto.');return true;}
   try{
    const result=await sock.sendMessage(peer.requester,{contacts:card});
    if(!result?.key?.id)throw Error('No confirmado');
    registerSent(peer.requester,result.key.id,'contact',numberCountry(number));
    let correction='';
    if(peer.oldCardId){
      try{
       const removed=await sock.sendMessage(peer.requester,{delete:{remoteJid:peer.requester,id:peer.oldCardId,fromMe:true}});
       correction=removed?.key?.id?' Tarjeta anterior de Nexus retirada.':' Retirada de la tarjeta anterior sin confirmar.';
      }catch{correction=' No se pudo retirar la tarjeta anterior.';}
    }
    await reply('✅ WhatsApp aceptó la tarjeta autorizada para '+peer.requester+(peer.country?' con prefijo de '+countryNames.of(peer.country):'')+'.'+correction);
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
     registerSent(p.to,sent.key.id,'contact',p.country);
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
 if(intent.number)contact.number=phone(intent.number);
 const name=contact.name||'';
 const reason=String(intent.reason||'').trim().slice(0,200);
 const card=safeCard(name,contact.number);
 if(!card||!destination.number||!reason){
   await reply('Indica dos números y el motivo si los nombres no están en tu lista privada autorizada. Ejemplo: «envía contacto Nombre | +código y número del contacto | +código y número del destinatario | motivo». No busco tu agenda.');
   return true;
 }
 const to=destination.number+'@s.whatsapp.net';
 if(ownNumberEquals(sock,to)||to===contact.number+'@s.whatsapp.net'){await reply('Indica un destinatario distinto de ti y del contacto que compartes.');return true;}
 if(!await canSend(to)){await reply('El destinatario no está habilitado para esta acción.');return true;}
 const response=await reply('🔐 *Confirmar tarjeta de contacto*\nContacto: '+name+' (+'+contact.number+')\nDestinatario: '+destination.name+' (+'+destination.number+')\nMotivo: '+reason+'\nResponde OK citando este mensaje únicamente si tienes permiso de esa persona para compartir su número. Responde NO para cancelar. Caduca en cinco minutos.');
 if(response?.key?.id)pending.set(current,{id:response.key.id,to,card,country:numberCountry(contact.number),expiresAt:now+5*60_000});
 return true;
}
function ownNumberEquals(sock,jid){return [sock?.user?.id,sock?.user?.lid].filter(Boolean).map(bare).includes(jid);}

async function requestContactFromPeer({action,chatId,message,sock,resolveOwnerDestination,sendOwnerNotice=(s,content,jid)=>s.sendMessage(jid,content),registerSent=()=>{},reply,enabled=async()=>true,now=Date.now()}){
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
 if(!await enabled())return true;
 if(peerGlobal.length>=6||peerPending.size>=20||now-(peerRecent.get(chatId)||0)<600000){await reply('Ya hay una solicitud reciente. Espera la autorización.');return true;}
 peerRecent.set(chatId,now);if(peerRecent.size>256)peerRecent.delete(peerRecent.keys().next().value);peerGlobal.push(now);
 const number=numberFor(name,aliases().contactos).number;
 try{
   const sent=await sendOwnerNotice(sock,{text:'🔐 *Solicitud de contacto*\nSolicitante: '+chatId+'\nContacto solicitado: '+name+'\nMotivo: '+(reason||'No indicado')+'\n'+(number?'Tarjeta propuesta: +'+number+'\nResponde OK citando este mensaje para autorizar.':'No tengo un número previamente autorizado. Cita este mensaje y responde OK +código de país y número, o un número local de Ecuador, para proporcionar y autorizar ese contacto.')+'\nResponde NO para rechazar. Autoriza solo si tienes permiso de compartir ese número. Caduca en cinco minutos.'},dest);
   if(!sent?.key?.id)throw Error('No confirmado');
   peerPending.set(sent.key.id,{group:dest,requester:chatId,name,number,expiresAt:now+5*60_000});
   registerSent(dest,sent.key.id,'text');
   await reply('Envié la solicitud al propietario. No compartiré el contacto sin su autorización.');
 }catch{await reply('No pude confirmar la solicitud al propietario. No la repetiré automáticamente.');}
 return true;
}
async function handleCountryCorrection({message,text,chatId,sock,resolveOwnerDestination,sendOwnerNotice=(s,content,jid)=>s.sendMessage(jid,content),registerSent=()=>{},reply,canRecall=()=>false,enabled=async()=>true,now=Date.now()}){
 const correction=countryCorrection(text,message);
 if(!correction||message?.key?.fromMe||!/^\d+@(?:s\.whatsapp\.net|lid)$/.test(bare(chatId)))return false;
 if(!correction.country){await reply('Indica el país del número de la tarjeta citada.');return true;}
 if(!correction.name||!safeCard(correction.name,'12345678')||!await canRecall(chatId,correction.id,'contact')){
  await reply('No puedo verificar que esa tarjeta fuera enviada por Nexus. Solicita el contacto de nuevo.');return true;
 }
 const label=countryNames.of(correction.country),prefix='+'+getCountryCallingCode(correction.country);
 if(await canRecall(chatId,correction.id,'contact:'+correction.country)){
  await reply('Correcto: la tarjeta que ya te envié está autorizada y tiene el prefijo de '+label+' ('+prefix+'). No hace falta otra autorización.');return true;
 }
 const group=await resolveOwnerDestination?.(sock);
 if(!group||!/^\d+(?:-\d+)?@g\.us$/.test(group)){await reply('No puedo pedir autorización al propietario ahora.');return true;}
 peerGlobal=peerGlobal.filter(t=>now-t<600000);
 for(const [id,p] of peerPending)if(p.expiresAt<=now)peerPending.delete(id);
 if(!await enabled())return true;
 const rateKey=chatId+':correction';
 if(peerGlobal.length>=6||peerPending.size>=20||now-(peerRecent.get(rateKey)||0)<600000){await reply('Ya hay una corrección reciente. Espera la decisión del propietario.');return true;}
 peerRecent.set(rateKey,now);if(peerRecent.size>256)peerRecent.delete(peerRecent.keys().next().value);peerGlobal.push(now);
 try{
  const sent=await sendOwnerNotice(sock,{text:'🔐 *Corrección de tarjeta de contacto*\nSolicitante: '+chatId+'\nContacto: '+correction.name+'\nPaís del número solicitado: '+label+' ('+prefix+')\nCita este aviso con OK y el número correcto para ese país (o NO). Solo autoriza si tienes permiso para compartirlo. Se enviará una tarjeta nueva y se intentará retirar la anterior de Nexus. Caduca en cinco minutos.'},group);
  if(!sent?.key?.id)throw Error('No confirmado');
  peerPending.set(sent.key.id,{group,requester:chatId,name:correction.name,country:correction.country,oldCardId:correction.id,expiresAt:now+300000});
  registerSent(group,sent.key.id,'text');
  await reply('Entendido: indicas que el número del contacto es de '+label+' ('+prefix+'). Pedí autorización al propietario para corregir la tarjeta.');
 }catch{await reply('No pude confirmar la solicitud de corrección.');}
 return true;
}
module.exports={parseContactIntent,isContactConfirmation,handleContactApproval,requestContactFromPeer,handleCountryCorrection,countryCorrection,nationalNumber,approvedNumber};
