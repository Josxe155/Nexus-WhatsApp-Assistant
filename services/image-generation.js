'use strict';
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {isChatbotEnabled,isChatMuted}=require('./firebase');
const pending=new Set();
let loader;
function imageRequest(text){
  const value=String(text||'').trim();
  const cmd=value.match(/^#imagen(?:\s+([\s\S]*))?$/i);
  if(cmd)return {prompt:String(cmd[1]||'').trim()};
  const normal=value.match(/^(?:(?:me\s+)?puedes\s+|(?:me\s+)?podrías\s+)?(?:genera(?:r|me)?|crea(?:r|me)?|ha[zc](?:er|me)?)\s+(?:una\s+)?imagen\s*(?:de\s+|sobre\s+|con\s+|:\s*)?([\s\S]+)$/i);
  return normal?{prompt:normal[1].trim()}:null;
}
async function sendGeneratedImage(sock,message,prompt,reply,{load=()=>loader ||= import(pathToFileURL(path.resolve(__dirname,'../src/apis/pollinations-free.js')).href)}={}){
  const jid=message?.key?.remoteJid;
  if(!/@(s\.whatsapp\.net|lid)$/.test(String(jid||''))||!await isChatbotEnabled()||await isChatMuted(jid))return;
  if(!prompt)return reply('🖼️ Usa #imagen seguido de una descripción.');
  if(pending.has(jid))return reply('⏳ Ya estoy preparando una imagen en este chat.');
  pending.add(jid);
  try{
    try { await sock.sendPresenceUpdate?.('composing',jid); } catch (_) {}
    const {generarImagenGratis}=await load();
    const image=await generarImagenGratis(prompt);
    if(!await isChatbotEnabled()||await isChatMuted(jid))return;
    await sock.sendMessage(jid,{image:image.buffer,mimetype:image.mime,caption:image.classic?'🖼️ Resultado de Pollinations gratuito.':'🖼️ Imagen generada.'},{quoted:message});
  }catch(_){
    if(await isChatbotEnabled()&&!await isChatMuted(jid))await reply('No pude generar una imagen válida con Pollinations gratuito. Puede que no haya cuota, modelo disponible o acceso. No se generó ninguna imagen.');
  }finally{pending.delete(jid);try{await sock.sendPresenceUpdate?.('paused',jid);}catch(_){}}
}
module.exports={imageRequest,sendGeneratedImage};
