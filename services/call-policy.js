'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {isNexusMention,stripNexusMention}=require('./invocation');
const {cleanName}=require('./contact-names');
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
function controlText(text){
 const input=isNexusMention(text)?stripNexusMention(text):String(text||'');
 return input.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/^@?nexus[,:\s]+/,'').replace(/^[¿¡]+|[?!.]+$/g,'').replace(/^por favor[,\s]+|[,\s]+por favor$/g,'').replace(/\s+/g,' ').trim();
}
function classifyCallPolicy(text){
 const raw=controlText(text);
 const rejection='(?:(?:el|modo de) )?(?:rechazo|bloqueo|silenciamiento)(?: automatico)?(?: de)?(?: las)? llamadas(?: entrantes)?';
 const polite='(?:(?:quiero|necesito|quisiera) que |(?:podrias|puedes) )?';
 if(new RegExp('^(?:estado(?: del| de)? '+rejection+'|(?:esta|sigue) (?:activo|activado) '+rejection+'|(?:estan|siguen) (?:silenciadas|rechazadas) las llamadas|(?:estas|sigues) rechazando llamadas|(?:estas|sigues) silenciando llamadas)$').test(raw))return 'status';
 if(new RegExp('^'+polite+'(?:desactiv(?:a|ar|es)|deshabilit(?:a|ar|es)|quit(?:a|ar|es)|cancel(?:a|ar|es)|suspend(?:e|er|as)|apag(?:a|ar|ues)) '+rejection+'$').test(raw))return 'allow';
 if(new RegExp('^'+polite+'(?:activ(?:a|ar|es)|habilit(?:a|ar|es)|enciend(?:e|er|as)|inici(?:a|ar|es)) '+rejection+'$').test(raw))return 'reject';
 // «Silenciar llamadas» significa aquí rechazo automático de llamadas privadas,
 // no cambiar el volumen, las notificaciones o el modo no molestar del teléfono.
 const incoming='(?:(?:todas|cualquier) )?(?:las )?llamadas?(?: entrantes| que (?:entren|lleguen|reciba))?';
 if(new RegExp('^(?:(?:por favor )?(?:silencia(?:r)?|rechaza(?:r)?|bloquea(?:r)?) '+incoming+'|(?:quiero|necesito) que (?:silencies|rechaces) '+incoming+'|(?:quiero|necesito) (?:silenciar|rechazar) '+incoming+'|(?:no (?:quiero|deseo) recibir) '+incoming+'|#llamadas (?:silenciar|rechazar|off))$').test(raw))return 'reject';
 if(new RegExp('^(?:(?:deja de (?:silenciar|rechazar)|(?:permite|acepta|habilita|reactiva|desilencia)(?:r)?) '+incoming+'|(?:quiero|necesito) que (?:permitas|aceptes|habilites|reactives) '+incoming+'|#llamadas (?:permitir|desilenciar|on))$').test(raw))return 'allow';
 if(new RegExp('^(?:(?:(?:no (?:quiero que )?|quiero que no )(?:rechaces|silencies)|deja que entren|vuelve a permitir|vuelve a aceptar) '+incoming+')$').test(raw))return 'allow';
 if(/^(?:#juego (?:on|activar)|#llamadas (?:rechazar|off)|voy a jugar(?:[,; ].*)?|(?:activa|activar) (?:el )?modo (?:de )?juego|rechaza(?:r)? (?:todas |cualquier )?(?:las )?llamadas(?: entrantes)?|quiero que (?:todas las|las|cualquier) llamadas? (?:sean|sea|se) rechazad[ao]s?|quiero que rechaces (?:todas |cualquier )?(?:las )?llamadas(?: entrantes)?)$/.test(raw))return 'reject';
 if(/^(?:#juego (?:off|desactivar)|#llamadas (?:permitir|on)|ya (?:termine|deje) de jugar|(?:desactiva|desactivar) (?:el )?modo (?:de )?juego|(?:acepta|permite) (?:las )?llamadas|deja de rechazar (?:las )?llamadas)$/.test(raw))return 'allow';
 if(/^(?:#juego|#llamadas|estado de llamadas|estado del modo de juego)$/.test(raw))return 'status';
 return null;
}
// Las órdenes de mensajes solo modifican la respuesta automática de Nexus,
 // nunca las notificaciones, el bloqueo de contactos ni los ajustes de WhatsApp.
function classifyMessagePolicy(text){
 const raw=controlText(text);
 const polite='(?:(?:quiero|necesito|quisiera) que |(?:podrias|puedes) )?';
 if(/^(?:activa|activar|habilita) (?:el )?silencio de (?:los )?mensajes$/.test(raw))return 'off';
 if(/^(?:desactiva|desactivar|quita|retira) (?:el )?silencio de (?:los )?mensajes$/.test(raw))return 'text';
 const global='(?:(?:el|las|la) )?(?:chatbot|asistente|nexus|modo de (?:mensajes|texto)|respuestas?(?: automaticas?)?(?: de nexus)?|(?:todos los |los )?mensajes(?: automaticos)?)';
 if(new RegExp('^'+polite+'(?:silenci(?:a|ar|es)|paus(?:a|ar|es)|desactiv(?:a|ar|es)|apag(?:a|ar|ues)|deten(?:er|gas)?) '+global+'$').test(raw)||/^(?:no (?:respondas|contestes) (?:los |ningun )?mensajes|deja de (?:responder|contestar) mensajes|quiero que no (?:respondas|contestes) mensajes)$/.test(raw))return 'off';
 if(new RegExp('^'+polite+'(?:activ(?:a|ar|es)|reactiv(?:a|ar|es)|habilit(?:a|ar|es)|reanud(?:a|ar|es)|enciend(?:e|er|as)|desilenci(?:a|ar|es)) '+global+'$').test(raw)||/^(?:vuelve a (?:responder|contestar) (?:los )?mensajes|(?:responde|contesta) (?:todos los |los )?mensajes)$/.test(raw))return 'text';
 if(new RegExp('^'+polite+'(?:silenci(?:a|ar|es)|paus(?:a|ar|es)) (?:este|el actual) chat$').test(raw)||/^(?:no (?:respondas|contestes) (?:en )?este chat|deja de responder en este chat)$/.test(raw))return 'mute';
 if(new RegExp('^'+polite+'(?:reactiv(?:a|ar|es)|habilit(?:a|ar|es)|desilenci(?:a|ar|es)|reanud(?:a|ar|es)) este chat$').test(raw)||/^(?:quita|retira|desactiva) el silencio (?:de|en) este chat$|^vuelve a responder en este chat$/.test(raw))return 'unmute';
 if(new RegExp('^'+polite+'(?:respond(?:e|er|as)|contest(?:a|ar|es)) (?:solo )?(?:por|con|en) texto$').test(raw)||/^(?:activa|activar|habilita) (?:el )?modo (?:de )?texto$/.test(raw))return 'text';
 if(new RegExp('^'+polite+'(?:respond(?:e|er|as)|contest(?:a|ar|es)) (?:solo )?(?:por|con|en) (?:voz|audio)$').test(raw)||/^(?:activa|activar|habilita) (?:el )?modo (?:de )?voz$/.test(raw))return 'voice';
 if(/^(?:desactiva(?:r)?|quita|apaga) (?:el )?(?:modo de )?voz$/.test(raw))return 'voice-off';
 if(/^(?:estado (?:de )?(?:los )?mensajes|estado de (?:las )?respuestas automaticas|modo de mensajes|(?:esta|sigue) (?:activo|activado) (?:el )?chatbot|(?:estas|sigues) respondiendo mensajes)$/.test(raw))return 'status';
 return null;
}
const RING_MS=2000,MAX_RING_MS=3000,MAX_PENDING=50;
const terminal=new Set(['preaccept','accept','reject','timeout','terminate']);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function callRejectionNotice({from,phone,calledAt,rejectedAt,isVideo,name}){
 if(!number(from)&&!localLid(from))return null;
 if(!Number.isFinite(calledAt)||!Number.isFinite(rejectedAt))return null;
 const label=cleanName(name),id=number(from)?'+'+number(from):String(from).replace(/:\d+@/,'@');
 const fmt=new Intl.DateTimeFormat('es-EC',{dateStyle:'medium',timeStyle:'medium',timeZone:'America/Guayaquil'});
 return '📵 *LLAMADA RECHAZADA*\nLlamó: '+(label?label+' ('+id+')':id)+(localLid(from)&&number(phone)?' · +'+number(phone):'')+'\nTipo: '+(isVideo?'Videollamada':'Llamada de voz')+'\nHora de llamada: '+fmt.format(calledAt)+'\nHora de rechazo: '+fmt.format(rejectedAt)+' (Ecuador)\nMotivo: rechazo automático activo.';
}
function createCallPolicy({getMode,setMode,load=loadExceptions,logger=console,now=()=>Date.now(),wait=pause}){
 const handled=new Map(),pending=new Map();
 const remember=id=>{handled.set(id,now());while(handled.size>300)handled.delete(handled.keys().next().value);};
 const cancelAll=()=>{for(const item of pending.values())item.cancelled=true;};
 async function command(action){
  if(action==='status')return (await getMode()?'📵 Rechazo automático activo: se rechazan llamadas privadas verificadas tras unos 2 segundos, excepto contactos protegidos.':'📞 Llamadas normales: no se rechazan automáticamente.');
  if(action==='reject'&&!load())return 'No activé el rechazo: no pude verificar la lista privada de excepciones.';
  if(action!=='reject')cancelAll();
  await setMode(action==='reject');
  logger.info?.('[Llamadas] Rechazo automático '+(action==='reject'?'activado.':'desactivado.'));
  return action==='reject'?'📵 Rechazo automático de llamadas activado. Esperaré 2 segundos antes de intentar rechazar cada llamada privada identificada, salvo tu contacto protegido. Las identidades desconocidas y las llamadas grupales no se rechazan. Registraré los rechazos confirmados en tu grupo privado. Para volver a recibir llamadas, escribe «@Nexus, permite las llamadas».':'📞 Rechazo automático desactivado. Las llamadas vuelven a su comportamiento normal.';
 }
 async function verifiedNumber(sock,c){
  const from=String(c.from||''),direct=number(from),offered=number(c.callerPn),mapped=mappedNumber(from);
  let resolved=null;
  if(!mapped&&localLid(from))try{resolved=number(await sock.signalRepository?.lidMapping?.getPNForLID(from));}catch{}
  const candidates=[...new Set([direct,offered,mapped,resolved].filter(Boolean))];
  return candidates.length===1?candidates[0]:null;
 }
 async function handleOffer(sock,c,item,{isActive,onRejected}){
  const from=String(c.from),calledAt=+new Date(c.date);
  // No se espera la red indefinidamente: pasada esta ventana, no rechazamos tarde.
  const canProceed=()=>!item.cancelled&&isActive()&&now()-item.receivedAt<=MAX_RING_MS;
  let expiry;
  const withinDeadline=promise=>Promise.race([promise,new Promise(resolve=>{expiry=setTimeout(()=>resolve(null),Math.max(0,MAX_RING_MS-(now()-item.receivedAt)));})]).finally(()=>clearTimeout(expiry));
  try{
   if(!canProceed()||!await withinDeadline(getMode()))return;
   const pn=await withinDeadline(verifiedNumber(sock,c)),exceptions=load();
   if(!pn||!exceptions||exceptions.has(pn)||!canProceed())return;
   const remaining=Math.max(0,RING_MS-(now()-item.receivedAt));
   if(remaining)await wait(remaining);
   if(!canProceed()||!await withinDeadline(getMode()))return;
   const again=await withinDeadline(verifiedNumber(sock,c)),latestExceptions=load();
   if(!again||again!==pn||!latestExceptions||latestExceptions.has(pn)||!canProceed())return;
   try{await sock.rejectCall(c.id,from);}
   catch{logger.warn?.('[Llamadas] WhatsApp no confirmó el rechazo; no se reintenta.');return;}
   const rejectedAt=now();
   logger.info?.('[Llamadas] Llamada privada rechazada; confirmación recibida.');
   try{await onRejected({from,phone:pn+'@s.whatsapp.net',calledAt,rejectedAt,isVideo:!!c.isVideo});}
   catch{logger.warn?.('[Llamadas] Rechazo confirmado, pero no se pudo enviar el registro privado.');}
  } finally {pending.delete(c.id);remember(c.id);}
 }
 async function onCalls(sock,calls,{isActive=()=>true,onRejected=async()=>{}}={}){
  if(typeof sock?.rejectCall!=='function'||!Array.isArray(calls)||!isActive())return;
  // Si el interlocutor cuelga o el usuario acepta, una actualización terminal cancela la espera.
  for(const c of calls){
   if(!c||c.offline||typeof c.id!=='string'||!c.id||c.id.length>200||!terminal.has(c.status))continue;
   const item=pending.get(c.id);if(item)item.cancelled=true;
   remember(c.id);
  }
  const jobs=[];
  for(const c of calls){
   if(!c||c.status!=='offer'||c.offline||c.isGroup||String(c.chatId||'').endsWith('@g.us')||typeof c.id!=='string'||!c.id||c.id.length>200)continue;
   const at=+new Date(c.date),receivedAt=now();
   if(!Number.isFinite(at)||Math.abs(receivedAt-at)>MAX_RING_MS)continue;
   const from=String(c.from||'');if(!number(from)&&!localLid(from))continue;
   if(handled.has(c.id)||pending.has(c.id)||pending.size>=MAX_PENDING)continue;
   // Reservar antes de cualquier await para evitar duplicar rechazos y avisos.
   const item={receivedAt,cancelled:false};pending.set(c.id,item);
   jobs.push(handleOffer(sock,c,item,{isActive,onRejected}));
  }
  const settled=await Promise.allSettled(jobs);
  if(settled.some(result=>result.status==='rejected'))logger.warn?.('[Llamadas] No se verificó un rechazo automático.');
 }
 return {command,onCalls};
}
module.exports={classifyCallPolicy,classifyMessagePolicy,createCallPolicy,loadExceptions,isExemptContact,number,mappedNumber,callRejectionNotice,RING_MS,MAX_RING_MS};
