'use strict';
const crypto=require('node:crypto');
const privateJid=jid=>/^\d+(?::\d+)?@(?:s\.whatsapp\.net|lid)$/.test(String(jid||''));
const bare=jid=>String(jid||'').replace(/:\d+@/,'@');
function cleanOutput(value){
 const text=String(value||'');
 return text
  .replace(/<(think|reasoning)>[\s\S]*?(?:<\/\1>|$)/gi,'')
  .replace(/(?:gsk_[A-Za-z0-9_-]{16,}|sk-or-v1-[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{30,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC )?PRIVATE KEY-----|$))/g,'[dato protegido]')
  .replace(/^\*Nexus\*(?:\s+\*Nexus\*)+/i,'*Nexus*').trim();
}
// Adaptar Markdown de modelos a la sintaxis de WhatsApp sin modificar código.
function formatWhatsAppText(value){
 const input=String(value||'');
 const pieces=input.split(/(\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)|\x60[^\x60\n]+\x60)/g);
 return pieces.map((part,i)=>{
  if(i%2)return part.replace(/^\x60\x60\x60[A-Za-z0-9_+-]+\n/,'\x60\x60\x60\n');
  return part
   .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,'$1: $2')
   .replace(/\*\*\*([^*\n]+)\*\*\*/g,'*_$1_*')
   .replace(/\*\*([^*\n]+)\*\*/g,'*$1*')
   .replace(/__([^_\n]+)__/g,'*$1*')
   .replace(/~~([^~\n]+)~~/g,'~$1~')
   .replace(/^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t]*$/gm,(_,title)=>{
     const clean=title.trim().replace(/^\*+|\*+$/g,'').replace(/\*/g,'');
     return clean?'*'+clean+'*':'';
   });
 }).join('').trim();
}
function preview(value){return cleanOutput(value).slice(0,300)||'(contenido protegido o vacío)';}
async function notifyOwner(sock,{action,reason,id,text},resolveOwnerDestination=null,registerSent=()=>{}){
 const jid=resolveOwnerDestination?await resolveOwnerDestination(sock):bare(sock?.user?.id);
 if(!jid||(!resolveOwnerDestination&&!privateJid(jid)))return false;
 try{
   const sent=await sock.sendMessage(jid,{text:'🛡️ *Registro de Nexus*\nAcción solicitada: '+action+'\nMotivo: '+reason+'\nMensaje: '+String(id||'').slice(0,100)+'\nVista previa: '+preview(text)});
   if(sent?.key?.id)registerSent(jid,sent.key.id,'text');
   return !!sent?.key?.id;
 }catch{return false;}
}
function createOwnAudit({notify=notifyOwner}={}){
 const seen=new Map();const recentByChat=new Map();
 return async function auditOwnReply({sock,chatId,sent,sourceId,expected,canRecall,logger=console,allowSameText=false,now=Date.now()}){
  const id=sent?.key?.id;
  if(!privateJid(chatId)||!id||!sourceId||!canRecall?.(chatId,id,'recall'))return;
  const key=chatId+':'+sourceId;
  const previous=seen.get(key);
  seen.delete(key);seen.set(key,id);
  if(seen.size>500)seen.delete(seen.keys().next().value);
  const actual=sent?.message?.conversation||sent?.message?.extendedTextMessage?.text||expected;
  const sanitized=cleanOutput(actual);
  const fingerprint=crypto.createHash('sha256').update(sanitized).digest('hex');
  const recent=recentByChat.get(chatId);
  const sameText=allowSameText&&recent&&recent.id!==id&&recent.fingerprint===fingerprint&&now-recent.at<15000;
  if(!sameText&&allowSameText){
    recentByChat.delete(chatId);recentByChat.set(chatId,{id,fingerprint,at:now});
    if(recentByChat.size>500)recentByChat.delete(recentByChat.keys().next().value);
  }
  let reason='',action='',content;
  if((previous&&previous!==id)||sameText){reason=previous&&previous!==id?'Respuesta duplicada para el mismo mensaje de entrada.':'Respuesta idéntica repetida en este chat en un intervalo muy breve.';action='Retirada para todos';content={delete:{remoteJid:chatId,id,fromMe:true}};}
  else if(actual!==sanitized&&(/<(?:think|reasoning)>|gsk_|sk-or-v1-|AIza|PRIVATE KEY-----/i.test(actual))){
   reason='La respuesta enviada contenía información técnica o sensible que no debía aparecer.';action='Retirada para todos';
   content={delete:{remoteJid:chatId,id,fromMe:true}};
  }else if(actual!==sanitized&&sanitized){
   reason='Corrección de formato verificable de un mensaje propio.';action='Edición';
   content={text:sanitized,edit:{remoteJid:chatId,id,fromMe:true}};
  }
  if(!content)return;
  try{
   if(!canRecall(chatId,id,action==='Edición'?'edit':'recall'))return;
   const result=await sock.sendMessage(chatId,content);
   if(!result?.key?.id){logger.warn?.('[NWA] Corrección propia sin confirmación.');return;}
   await notify(sock,{action,reason,id,text:actual});
   logger.info?.('[NWA] Corrección propia solicitada y registrada.');
  }catch{logger.warn?.('[NWA] No se pudo confirmar la corrección propia; no se reintenta.');}
 };
}
module.exports={cleanOutput,formatWhatsAppText,notifyOwner,createOwnAudit};
