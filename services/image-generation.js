'use strict';
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {isChatbotEnabled,isChatMuted}=require('./firebase');
const pending=new Set();
let loader;
function imageRequest(text){
  const value=String(text||'').trim();
  const normal=value.match(/^[¿¡]?(?:(?:hola|oye|nexus|por favor)[,.:!\s]+)*(?:(?:me\s+)?(?:puedes|podr[ií]as|podr[ií]a)\s+|(?:quiero\s+que\s+)|(?:necesito\s+que\s+))?(?:gener(?:a|ar|ame|as|es)|cre(?:a|ar|ame|as|es)|cr[eé]ame|gen[eé]rame|haz(?:me)?|hacer(?:me)?|hagas|realiz(?:a|ar|ame|as|es)|real[ií]zame|dibuja(?:r|me)?|dib[uú]jame)\s+(?:una\s+)?(?:imagen|ilustraci[oó]n|dibujo|foto)\b\s*(?:de\s+|sobre\s+|con\s+|:\s*)?([\s\S]*)$/i);
  return normal?{prompt:normal[1].trim().replace(/[?¿]$/,'').trim()}:null;
}
async function sendGeneratedImage(sock,message,prompt,reply,{manualInvocation=false,onSent=()=>{},load=()=>loader ||= import(pathToFileURL(path.resolve(__dirname,'../src/apis/pollinations-free.js')).href)}={}){
  const jid=message?.key?.remoteJid;
  if(!/@(s\.whatsapp\.net|lid)$/.test(String(jid||''))||(!manualInvocation&&!await isChatbotEnabled())||await isChatMuted(jid))return;
  if(!prompt)return reply('🖼️ Dime qué imagen quieres que cree.');
  if(pending.has(jid))return reply('⏳ Ya estoy preparando una imagen en este chat.');
  if(pending.size>=2)return reply('Estoy preparando otras imágenes. Intenta en un momento.');
  pending.add(jid);
  try{
    try { await sock.sendPresenceUpdate?.('composing',jid); } catch (_) {}
    const {generarImagenGratis}=await load();
    const image=await generarImagenGratis(prompt);
    if((!manualInvocation&&!await isChatbotEnabled())||await isChatMuted(jid))return;
    const sent=await sock.sendMessage(jid,{image:image.buffer,mimetype:image.mime,caption:'🖼️ Aquí tienes la imagen.'},{quoted:message});
    if(sent?.key?.id)onSent(jid,sent.key.id,'image');
  }catch(_){
    if((manualInvocation||await isChatbotEnabled())&&!await isChatMuted(jid))await reply('No pude generar la imagen ahora. Puede que la cuota gratuita esté agotada o el servicio no esté disponible. No se generó ninguna imagen.');
  }finally{pending.delete(jid);try{await sock.sendPresenceUpdate?.('paused',jid);}catch(_){}}
}
module.exports={imageRequest,sendGeneratedImage};
