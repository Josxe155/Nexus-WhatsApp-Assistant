'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {isNexusMention,stripNexusMention}=require('./invocation');
const PRIVATE=path.join(__dirname,'../config/call-policy.local.json');
const AUTH=path.join(__dirname,'../baileys_auth_info');
const number=value=>{const m=String(value||'').match(/^(\d{7,15})(?::\d+)?@s\.whatsapp\.net$/);return m?m[1]:null;};
const localLid=value=>String(value||'').match(/^(\d+)(?::\d+)?@lid$/)?.[1]||null;
function loadExceptions(){
 try{
  const data=JSON.parse(fs.readFileSync(PRIVATE,'utf8'));
  if(!Array.isArray(data.exemptNumbers)||!data.exemptNumbers.length||!data.exemptNumbers.every(n=>typeof n==='string'&&/^\d{7,15}$/.test(n)))return null;
  return new Set(data.exemptNumbers);
 }catch{return null;}
}
function mappedNumber(jid){
 const lid=localLid(jid);
 if(!lid)return null;
 try { const raw=String(JSON.parse(fs.readFileSync(path.join(AUTH,'lid-mapping-'+lid+'_reverse.json'),'utf8')));return /^\d{7,15}$/.test(raw)?raw:number(raw); }catch{return null;}
}
function isExemptContact(jid,{exceptions=loadExceptions(),resolve=mappedNumber}={}){
 if(!exceptions)return false;
 const n=number(jid)||resolve(jid);
 return !!n&&exceptions.has(n);
}
function classifyCallPolicy(text){
 const input=isNexusMention(text)?stripNexusMention(text):String(text||'');
 const raw=input.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/^@?nexus[,:\s]+/,'').replace(/^[¿¡]|[?!.]+$/g,'').trim();
 // «Silenciar llamadas» significa aquí rechazo automático de llamadas privadas,
 // no cambiar el volumen, las notificaciones o el modo no molestar del teléfono.
 const incoming='(?:(?:todas|cualquier) )?(?:las )?llamadas?(?: entrantes| que (?:entren|lleguen|reciba))?';
 if(new RegExp('^(?:(?:por favor )?(?:silencia(?:r)?|rechaza(?:r)?|bloquea(?:r)?) '+incoming+'|(?:quiero|necesito) que (?:silencies|rechaces) '+incoming+'|(?:quiero|necesito) (?:silenciar|rechazar) '+incoming+'|(?:no (?:quiero|deseo) recibir) '+incoming+'|#llamadas (?:silenciar|rechazar|off))$').test(raw))return 'reject';
 if(new RegExp('^(?:(?:deja de (?:silenciar|rechazar)|(?:permite|acepta|habilita|reactiva|desilencia)(?:r)?) '+incoming+'|(?:quiero|necesito) que (?:permitas|aceptes|habilites|reactives) '+incoming+'|#llamadas (?:permitir|desilenciar|on))$').test(raw))return 'allow';
 if(/^(?:#juego (?:on|activar)|#llamadas (?:rechazar|off)|voy a jugar(?:[,; ].*)?|(?:activa|activar) (?:el )?modo (?:de )?juego|rechaza(?:r)? (?:todas |cualquier )?(?:las )?llamadas(?: entrantes)?|quiero que (?:todas las|las|cualquier) llamadas? (?:sean|sea|se) rechazad[ao]s?|quiero que rechaces (?:todas |cualquier )?(?:las )?llamadas(?: entrantes)?)$/.test(raw))return 'reject';
 if(/^(?:#juego (?:off|desactivar)|#llamadas (?:permitir|on)|ya (?:termine|deje) de jugar|(?:desactiva|desactivar) (?:el )?modo (?:de )?juego|(?:acepta|permite) (?:las )?llamadas|deja de rechazar (?:las )?llamadas)$/.test(raw))return 'allow';
 if(/^(?:#juego|#llamadas|estado de llamadas|estado del modo de juego)$/.test(raw))return 'status';
 return null;
}
function createCallPolicy({getMode,setMode,load=loadExceptions,logger=console,now=()=>Date.now()}){
 const handled=new Map();
 async function command(action){
  if(action==='status')return (await getMode()?'📵 Rechazo automático activo: se rechazan llamadas privadas verificadas, excepto contactos protegidos.':'📞 Llamadas normales: no se rechazan automáticamente.');
  if(action==='reject'&&!load())return 'No activé el rechazo: no pude verificar la lista privada de excepciones.';
  await setMode(action==='reject');
  logger.info?.('[Llamadas] Rechazo automático '+(action==='reject'?'activado.':'desactivado.'));
  return action==='reject'?'📵 Rechazo automático de llamadas activado. Rechazaré las llamadas privadas identificadas, salvo tu contacto protegido. Las identidades desconocidas y las llamadas grupales no se rechazan. Para volver a recibir llamadas, escribe «@Nexus, permite las llamadas» o «@Nexus, ya terminé de jugar».':'📞 Rechazo automático desactivado. Las llamadas vuelven a su comportamiento normal.';
 }
 async function onCalls(sock,calls,{isActive=()=>true}={}){
  if(typeof sock?.rejectCall!=='function'||!Array.isArray(calls)||!isActive())return;
  const exceptions=load();if(!exceptions||!await getMode())return;
  for(const c of calls){
   if(!c||c.status!=='offer'||c.offline||c.isGroup||String(c.chatId||'').endsWith('@g.us')||typeof c.id!=='string'||!c.id||c.id.length>200)continue;
   const at=+new Date(c.date);if(!Number.isFinite(at)||Math.abs(now()-at)>60000)continue;
   const from=String(c.from||'');
   if(!number(from)&&!localLid(from))continue;
   const direct=number(from),offered=number(c.callerPn),mapped=mappedNumber(from);
   let resolved=null;
   if(!mapped&&localLid(from)){
    try{resolved=number(await sock.signalRepository?.lidMapping?.getPNForLID(from));}catch{}
   }
   const candidates=[...new Set([direct,offered,mapped,resolved].filter(Boolean))];
   const pn=candidates.length===1?candidates[0]:null;
   // El LID no resuelto podría ser el contacto protegido. Nunca rechazar por inferencia.
   if(!pn||exceptions.has(pn)||!isActive()||!await getMode())continue;
   if(handled.has(c.id))continue;
   handled.set(c.id,now());while(handled.size>300)handled.delete(handled.keys().next().value);
   try{await sock.rejectCall(c.id,from);logger.info?.('[Llamadas] Llamada privada rechazada por modo de juego.');}
   catch{logger.warn?.('[Llamadas] WhatsApp no confirmó el rechazo; no se reintenta.');}
  }
 }
 return {command,onCalls};
}
module.exports={classifyCallPolicy,createCallPolicy,loadExceptions,isExemptContact,number,mappedNumber};
