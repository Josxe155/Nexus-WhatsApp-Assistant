'use strict';
const {createHash}=require('node:crypto');
const {isNexusMention,stripNexusMention}=require('./invocation');
const {cleanName}=require('./contact-names');
const THRESHOLDS=[5,15,25,50,75,100];
const normal=t=>String(t||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
// Criterios conservadores: frases breves dirigidas al asistente, no palabras sueltas en relatos.
function directedAttack(text,{directed=false}={}){
 const raw=normal(text);
 if(!raw||raw.length>180||/[«»“”"'\x60]/.test(raw)||/\b(?:jaja|jajaja|xd|jiji|broma|significa|significado|ejemplo|dijo|dijeron|insulto|traduce|explica|define)\b/.test(raw))return null;
 const named=isNexusMention(text)||/^nexus(?:[,:!\s]|$)/i.test(raw);
 const t=normal(stripNexusMention(raw)).replace(/^nexus[,:!\s]+/,'').replace(/^[¡¿\s]+|[!?.\s]+$/g,'').trim();
 if(!named&&!directed)return null;
 if(/^(?:come(?:te)?|vete a la|anda a la)\s+(?:mrd|mierda|vrg|verga)(?:\s+nexus)?$/.test(t))return 'insulto directo o grosería dirigida';
 if(/^(?:(?:tu\s+)?eres\s+(?:un[a]?\s+)?|(?:callate|cierra la boca)[,\s]+|(?:pinche|maldito|maldita)\s+)?(?:idiota|imbecil|estupido|estupida|pendejo|pendeja|hdp|hdpt|hijo de puta|hija de puta|basura|inutil|putito|putita|puto|puta|gilipollas|mongolico)(?:\s+de\s+(?:mrd|mierda))?$/.test(t))return 'insulto personal dirigido a Nexus («'+(t.match(/hijo de puta|hija de puta|idiota|imbecil|estupido|estupida|pendejo|pendeja|hdpt|hdp|basura|inutil|putito|putita|puto|puta|gilipollas|mongolico/)?.[0]||'insulto')+'»)';
 if(/^(?:no sirves para nada|eres una mierda|eres una mrd|eres un asco|te odio nexus)$/.test(t))return 'descalificación directa';
 return null;
}
function createToleranceTracker({now=()=>Date.now(),maxChats=200,idleMs=3600000}={}){
 const chats=new Map();
 function record(chatKey,attempts){
  if(!chatKey||!Array.isArray(attempts)||!attempts.length)return {score:0,hit:false,milestones:[],reason:null};
  const t=now();let row=chats.get(chatKey);
  if(!row||t-row.lastAt>=idleMs)row={score:0,lastAt:t,seen:new Set()};
  let hit=false,reason=null;const milestones=[];
  for(const a of attempts){
   if(!a?.reason||typeof a.id!=='string'||!a.id||a.id.length>200||row.seen.has(a.id))continue;
   row.seen.add(a.id);while(row.seen.size>128)row.seen.delete(row.seen.values().next().value);
   hit=true;reason=a.reason;const before=row.score;row.score=Math.min(100,before+5);
   milestones.push(...THRESHOLDS.filter(n=>before<n&&n<=row.score));row.lastAt=t;
  }
  if(hit){chats.delete(chatKey);chats.set(chatKey,row);while(chats.size>maxChats)chats.delete(chats.keys().next().value);}
  return {score:row.score,hit,milestones,reason};
 }
 return {record};
}
const tracker=createToleranceTracker();
const chatFingerprint=id=>createHash('sha256').update(String(id)).digest('hex').slice(0,8);
function toleranceNotice({chatId,name,score,milestones,reason}){
 const id=String(chatId||'');
 if(!/^\d+(?::\d+)?@(?:lid|s\.whatsapp\.net)$/.test(id))return null;
 const label=cleanName(name);
 return '🛡️ *CONTADOR DE TOLERANCIA*\nChat: '+(label?label+' ('+id+')':id)+'\nTolerancia agotada: '+score+'%\nMotivo: '+reason+(milestones.length>1?'\nUmbrales alcanzados: '+milestones.map(n=>n+'%').join(', '):'')+(score===100?'\nLímite alcanzado: Nexus podrá responder con firmeza, sin hostigamiento.':'');
}
function greetingOnly(text){return /^(?:hola|holaa+|buenas|buenos dias|buenas tardes|buenas noches|hey|saludos)[!?. ,]*$/i.test(normal(stripNexusMention(text)));}
function stripRepeatedGreeting(answer,{current='',continued=false}={}){
 const a=String(answer||'').trim();
 if(!continued&&greetingOnly(current))return a;
 const rest=a.replace(/^(?:¡\s*)?(?:hola+|hey|buenos d[ií]as|buenas tardes|buenas noches|buenas|saludos)\b[!.,:\s]*/iu,'').trim();
 return rest||a;
}
const comparable=t=>normal(t).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
function repeatedAnswer(answer,history,current){
 const ask=normal(current);
 if(/\b(?:repite|repitelo|repetir|otra vez|vuelve a decir|dilo de nuevo)\b/.test(ask))return false;
 const a=comparable(answer);
 return !!a&&(history||[]).slice(-8).some(x=>x?.role==='assistant'&&comparable(x.content)===a);
}
module.exports={THRESHOLDS,directedAttack,createToleranceTracker,tracker,chatFingerprint,toleranceNotice,stripRepeatedGreeting,repeatedAnswer,greetingOnly};
