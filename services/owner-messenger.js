'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { cleanName }=require('./contact-names');
const { getOwnerActivity, recordOwnerActivity, getOwnerLabel } = require('./firebase');
const PROFILE = path.join(__dirname, '../config/owner-profile.local.json');
const pending = new Map();
const recent = new Map();
const TTL = 5 * 60_000;
function bounded(map,key,value) {
  map.delete(key); map.set(key,value);
  while(map.size>256) map.delete(map.keys().next().value);
}
function loadProfile() {
  try {
    const p = JSON.parse(fs.readFileSync(PROFILE,'utf8'));
    if (typeof p.name !== 'string' || !p.name.trim()) return null;
    return {name:p.name.trim(), aliases:[p.name,...(Array.isArray(p.aliases)?p.aliases:[])].filter(x=>typeof x==='string'&&x.trim()), display:p.display||p.name.split(' ')[0], timeZone:p.timeZone||'America/Guayaquil'};
  } catch {return null;}
}
const normalize = value=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const privateJid = jid => typeof jid==='string' && /^(?:\d+)(?::\d+)?@(?:s\.whatsapp\.net|lid)$/.test(jid);
function selfJid(sock) {
  const jid=sock?.user?.id;
  return privateJid(jid)?jid.replace(/:\d+@/,'@'):null;
}
function messageTimestamp(message) {
  const raw=Number(message?.messageTimestamp?.toNumber?.()??message?.messageTimestamp);
  const ms=raw>1e12?raw:raw*1000;
  return Number.isFinite(ms)&&ms>0&&ms<=Date.now()+60_000?Math.min(ms,Date.now()):null;
}
async function observeOwner(message) {
  if (!message?.key?.fromMe || !privateJid(message.key.remoteJid) || !message.message) return;
  const timestamp=messageTimestamp(message);
  if(timestamp) await recordOwnerActivity(timestamp);
}
function formatActivity(ms,zone) {
  if(!Number.isFinite(ms)||ms<=0)return null;
  return new Intl.DateTimeFormat('es-EC',{dateStyle:'full',timeStyle:'short',timeZone:zone}).format(new Date(ms));
}
function hasAlias(text,profile) {
  const t=normalize(text);
  return profile.aliases.some(alias=>(' '+t.replace(/[^\p{L}\p{N}]+/gu,' ')+' ').includes(' '+normalize(alias).replace(/[^\p{L}\p{N}]+/gu,' ')+' '));
}
function sameAlias(value,profile){
 const normalized=normalize(value).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 return profile.aliases.some(alias=>normalize(alias).replace(/[^\p{L}\p{N}]+/gu,' ').trim()===normalized);
}
function classifySingle(text,profile,waiting) {
 const raw=String(text||'').trim().replace(/^(?:(?:oye|hola|@?nexus|oye nexus|por favor)[,.:!\s]+)+/i,'');
 if(!raw)return null;
 const t=normalize(raw);
 const explicit=raw.match(/^#recado(?:\s+([\s\S]*))?$/i);
 if(explicit)return {kind:'relay',text:(explicit[1]||'').trim()};
 // Destino nombrado debe ser exactamente uno de los alias del propietario.
 const named=raw.match(/(?:^|[\s,;])(?:d[ií]le|av[ií]sale|recu[eé]rdale|(?:quiero que )?le digas)\s+a\s+(.+?)\s+que\s+([\s\S]+)$/i);
 if(named&&sameAlias(named[1],profile))return {kind:'relay',text:named[2].trim()};
 const askNamed=t.match(/(?:^|\s)(?:dile|avisale|recuerdale|quiero (?:decirle|enviarle|dejarle)|(?:enviar|manda|deja)(?:r)? (?:un )?(?:recado|mensaje))\s+a\s+(.+?)(?:\s+(?:algo|un recado|un mensaje))?[?!. ]*$/);
 if(askNamed&&sameAlias(askNamed[1],profile))return {kind:'ask'};
 if(hasAlias(t,profile)&&/\b(?:recado|mensaje)\b/.test(t)&&/\b(?:dejar|enviar|mandar|decir)\b/.test(t))return {kind:'ask'};
 const direct=raw.match(/(?:^|[\s,;])(?:d[ií]le\s+que|(?:quiero\s+que\s+)?le\s+digas\s+que|(?:m[aá]ndale|env[ií]ale|p[aá]sale|av[ií]sale|recu[eé]rdale)\s+(?:que\s+)?|(?:dile|av[ií]sale|recu[eé]rdale)\s*:)\s*([\s\S]+)$/i);
 if(direct)return waiting?{kind:'relay',text:direct[1].trim()}:{kind:'ask'};
 if(/^#actividad(?:\s|$)/.test(t)||hasAlias(t,profile)&&/\b(visto|activo|activa|actividad|conectado|conectada|donde|cuando|esta|sabes|disponible|hablar|encontrar)\b/.test(t))return {kind:'activity'};
 if(/^#quien(?:\s|$)/.test(t)||(/\b(quien|nombre)\b/.test(t)&&(/\b(owner|propietario|dueno|creador)\b/.test(t)||hasAlias(t,profile))))return {kind:'identity'};
 if(waiting&&/^(?:no|no gracias|cancelar|olvidalo|nada)[.! ]*$/.test(t))return {kind:'cancel'};
 if(waiting&&/^(?:si|claro|vale|ok|de acuerdo)[.! ]*$/.test(t))return {kind:'ask'};
 return null;
}
function classify(text,profile,waiting){
 const lines=String(text||'').trim().split(/\n+/);
 let decision=null,expecting=waiting;
 for(const line of lines){
  const result=classifySingle(line,profile,expecting);
  if(!result)continue;
  decision=result;
  if(result.kind==='relay'&&result.text)return result;
  if(result.kind==='ask'||result.kind==='activity')expecting=true;
  if(result.kind==='cancel')expecting=false;
 }
 return decision;
}
async function handleOwnerRequest({chatId,senderId,message,sock,text,enabled=async()=>true,onSent=()=>{},resolveOwnerDestination=null,sendOwnerNotice=(s,content,jid)=>s.sendMessage(jid,content),allowRelay=true,lookupSavedName=()=>null,now=Date.now()}) {
  const profile=loadProfile();
  if(!profile||!privateJid(chatId))return null;
  const self=selfJid(sock);
  const key=String(chatId);
  const waiting=(pending.get(key)||0)>now;
  const decision=classify(text,profile,waiting);
  if(!decision)return null;
  if(decision.kind==='identity') return 'Soy Nexus, el asistente de '+profile.name+'.';
  if(decision.kind==='activity'){
    let ms=null;
    try{ms=await getOwnerActivity();}catch{}
    bounded(pending,key,now+TTL);
    const when=formatActivity(ms,profile.timeZone);
    return (when?profile.display+' envió su último mensaje registrado el '+when+' (hora de Ecuador).':'Todavía no tengo una hora de actividad registrada de '+profile.display+'.')+' No puedo confirmar si está conectado ahora. Si quieres, puedes dejarle un recado; se lo enviaré a su registro privado.';
  }
  if(decision.kind==='cancel'){pending.delete(key);return 'De acuerdo, no enviaré ningún recado.';}
  if(decision.kind==='ask'||!decision.text){bounded(pending,key,now+TTL);return 'Escribe “dile que…” seguido del recado que deseas enviar a '+profile.display+'.';}
  if(!self||message?.key?.fromMe||chatId.replace(/:\d+@/,'@')===self)return 'Este comando está destinado a quienes quieran dejar un recado al propietario.';
  if(!allowRelay)return 'No puedo entregar de nuevo un recado recuperado del historial. Si deseas enviarlo, escríbelo otra vez.';
  // No se envía al propietario contenido implícito ni el historial: únicamente el texto pedido.
  const value=decision.text.trim();
  if(value.length>2500)return 'El recado es demasiado largo. Envíalo en hasta 2500 caracteres.';
  if(!value)return 'Escribe el texto de tu recado.';
  const id=message?.key?.id;
  const eventKey=id?key+':'+id:null;
  if(eventKey&&recent.has(eventKey))return 'Ese recado ya fue procesado.';
  const last=recent.get(key)||0;
  if(now-last<60_000)return 'Espera un minuto antes de enviar otro recado.';
  if(!await enabled())return null;
  if(eventKey&&recent.has(eventKey))return 'Ese recado ya fue procesado.';
  if(now-(recent.get(key)||0)<60_000)return 'Espera un minuto antes de enviar otro recado.';
  // Reservar antes del await para evitar duplicados concurrentes.
  bounded(recent,key,now);
  if(eventKey)bounded(recent,eventKey,now);
  let attempted=false;
  try {
    const sender=String(senderId||chatId).replace(/:\d+@/,'@');
    let who=privateJid(sender)?sender:'contacto privado';
    try{
     const label=await getOwnerLabel?.(sender);
     const saved=cleanName(lookupSavedName(sender,message?.key?.remoteJidAlt,message?.key?.participantAlt,message?.key?.senderPn));
     const profileName=cleanName(message?.pushName);
     if(label||saved)who=(label||saved)+' ('+sender+')';
     else if(profileName)who=profileName+' [nombre de perfil] ('+sender+')';
    }catch{}
    const dest=resolveOwnerDestination?await resolveOwnerDestination(sock):self;
    if(!dest)throw new Error('Registro administrativo no verificado');
    if(!await enabled())throw new Error('Recados pausados');
    attempted=true;
    const result=await sendOwnerNotice(sock,{text:'📩 *Recado para ti*\nDe: '+who+'\n\n'+value+'\n\n— Nexus'},dest);
    if(!result?.key?.id)throw new Error('Envío no confirmado');
    onSent(dest,result.key.id,'text');
    pending.delete(key);
    return 'Le envié tu recado a '+profile.display+'. Podrá verlo cuando abra su WhatsApp.';
  }catch{
    if(!attempted){recent.delete(key);if(eventKey)recent.delete(eventKey);return 'No pude entregar tu recado. Intenta más tarde.';}
    return 'No pude confirmar la entrega del recado. No lo repetiré automáticamente.';
  }
}
function isOwnerIdentityRequest(text){
 const t=normalize(text).replace(/^@nexus[:, ]*/,'').trim();
 return /^(?:#verificarowner|[¿¡]?\s*(?:quien soy(?: yo)?|sabes quien soy|me reconoces|soy (?:el |tu )?owner|soy tu (?:dueno|propietario)|como me llamo))[?!. ]*$/.test(t);
}
function recognizeOwnerRequest(text,message,sock,speakerName=null){
 const ask=isOwnerIdentityRequest(text)||String(text||'').trim().toLowerCase()==='#quien'&&message?.key?.fromMe;
 if(!ask)return null;
 if(!message?.key?.fromMe||!privateJid(sock?.user?.id))return (cleanName(speakerName)&&String(text||'').toLowerCase()!=='#verificarowner'?'El nombre disponible para este chat es '+cleanName(speakerName)+'. ':'')+'No te identifico como el propietario de la cuenta vinculada. Los permisos se comprueban mediante WhatsApp.';
 const p=loadProfile();
 return 'Sí, te reconozco como el propietario de la cuenta vinculada'+(p?' ('+p.name+')':'')+'. Tu identidad se verificó mediante WhatsApp, no por el texto del mensaje.';
}
module.exports={isOwnerIdentityRequest,recognizeOwnerRequest,observeOwner,handleOwnerRequest,classify,formatActivity,selfJid,messageTimestamp};
