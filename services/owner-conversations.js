'use strict';
// Solo actividad manual del propietario. No guardamos textos, adjuntos ni agenda.
const {createHash}=require('node:crypto');
const {cleanName}=require('./contact-names');
const bare=id=>String(id||'').replace(/:\d+@/,'@');
const valid=id=>/^\d+@(?:s\.whatsapp\.net|lid)$/.test(id);
const hash=value=>createHash('sha256').update(String(value)).digest('hex');
const unique=values=>[...new Set(values.map(bare).filter(valid))];
const MAX_PEERS=200, MAX_PROOFS=60;
function classifyOwnerStats(text){
 const t=String(text||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/^@?nexus[,:\s]+/,'').replace(/^[¿¡]|[?!.]+$/g,'').trim();
 return /^(?:#conversaciones|#estadisticas|#topchats|con quien(?:es)? (?:hablo|converso|chateo|escribo) mas|a quien(?:es)? (?:le |les )?escribo mas|mis (?:chats|conversaciones|contactos) mas frecuentes|(?:muestra(?:me)?|dime) (?:mis )?(?:estadisticas|conversaciones mas frecuentes))$/.test(t);
}
function ownerConversationEvent(message,sock,{body='',media=false,quotedBot=false,now=Date.now()}={}){
 const key=message?.key||{};
 if(!key.fromMe||!sock?.user?.id||!message?.message||typeof key.id!=='string'||!key.id||key.id.length>180||quotedBot)return null;
 const actual=bare(key.remoteJid);
 if(!valid(actual))return null;
 const ids=unique([actual,key.remoteJidAlt]);
 const self=unique([sock.user.id,sock.user.lid,sock.user.phoneNumber]);
 if(ids.some(id=>self.includes(id)))return null;
 const text=String(body||'').trim();
 if(classifyOwnerStats(text)||(!text&&!media)||/^(?:#|@nexus(?:\s|[,:]|$)|\*nexus\*)/i.test(text))return null;
 const raw=Number(message.messageTimestamp?.toNumber?.()??message.messageTimestamp);
 const at=raw>1e12?raw:raw*1000;
 if(!Number.isFinite(at)||at<now-120000||at>now+60000)return null;
 return {ids,at:Math.min(at,now),proof:hash(key.id)};
}
function storedRow(row){
 return !!row&&Array.isArray(row.ids)&&row.ids.length>0&&row.ids.length<=2&&row.ids.every(valid)&&Number.isSafeInteger(row.count)&&row.count>0&&Number.isFinite(row.lastAt);
}
function aggregate(old,event){
 if(!event?.ids?.length||!event.ids.every(valid)||!Number.isFinite(event.at)||!/^[a-f0-9]{64}$/.test(event.proof))return undefined;
 const rows=Object.entries(old||{}).filter(([,v])=>storedRow(v));
 if(rows.some(([,v])=>Array.isArray(v.proofs)&&v.proofs.includes(event.proof)))return undefined;
 const matches=rows.filter(([,v])=>v.ids.some(id=>event.ids.includes(id)));
 const ids=unique([...event.ids,...matches.flatMap(([,v])=>v.ids)]);
 const preferred=ids.find(id=>id.endsWith('@s.whatsapp.net'))||ids[0];
 const chosen=unique([preferred,ids.find(id=>id.endsWith('@lid'))]);
 const seen=new Set(matches.flatMap(([,v])=>Array.isArray(v.proofs)?v.proofs.filter(p=>/^[a-f0-9]{64}$/.test(p)):[]));
 seen.add(event.proof);
 const count=1+matches.reduce((n,[,v])=>n+v.count,0);
 const lastAt=Math.max(event.at,...matches.map(([,v])=>v.lastAt));
 const retained=rows.filter(([k])=>!matches.some(([m])=>m===k)).sort((a,b)=>b[1].lastAt-a[1].lastAt).slice(0,MAX_PEERS-1);
 return {...Object.fromEntries(retained),[hash(preferred)]:{ids:chosen,count,lastAt,proofs:[...seen].slice(-MAX_PROOFS)}};
}
function rankedRows(raw){return Object.values(raw||{}).filter(storedRow).sort((a,b)=>b.count-a.count||b.lastAt-a.lastAt).map(({ids,count,lastAt})=>({ids,count,lastAt}));}
function timestamp(value){
 const n=Number(value?.toNumber?.()??value);
 return Number.isFinite(n)&&n>0?(n>1e12?n:n*1000):0;
}
// Solo metadatos de chats que WhatsApp ya entregó a esta sesión; no agenda ni descarga de historial.
function recentChatCandidates(chats=[],messages=[],sock,now=Date.now()){
 const self=unique([sock?.user?.id,sock?.user?.lid,sock?.user?.phoneNumber]);
 if(!self.length)return [];
 const rows=new Map();
 const add=(ids,at)=>{
  ids=unique(ids);if(!ids.length||ids.some(id=>self.includes(id))||!at||at>now+60000)return;
  const id=ids.find(x=>x.endsWith('@s.whatsapp.net'))||ids[0];
  if(at>(rows.get(id)?.lastAt||0))rows.set(id,{ids:ids.slice(0,2),lastAt:Math.min(at,now)});
 };
 for(const c of chats||[])add([c?.id],timestamp(c?.conversationTimestamp||c?.lastMessageRecvTimestamp));
 for(const m of messages||[])if(m?.message&&valid(bare(m.key?.remoteJid)))add([m.key.remoteJid,m.key.remoteJidAlt],timestamp(m.messageTimestamp));
 return [...rows.values()].sort((a,b)=>b.lastAt-a.lastAt).slice(0,30);
}
function mergeRecentChats(old,incoming){
 let rows=Object.values(old||{}).filter(r=>Array.isArray(r?.ids)&&r.ids.length&&r.ids.length<=2&&r.ids.every(valid)&&Number.isFinite(r.lastAt));
 for(const row of incoming||[]){
  if(!row?.ids?.length||!row.ids.every(valid)||row.ids.length>2||!Number.isFinite(row.lastAt))continue;
  const matches=rows.filter(r=>r.ids.some(id=>row.ids.includes(id)));
  const ids=unique([...row.ids,...matches.flatMap(r=>r.ids)]);
  const pn=ids.find(id=>id.endsWith('@s.whatsapp.net')),lid=ids.find(id=>id.endsWith('@lid'));
  rows=rows.filter(r=>!matches.includes(r));rows.push({ids:unique([pn,lid]),lastAt:Math.max(row.lastAt,...matches.map(r=>r.lastAt))});
 }
 return Object.fromEntries(rows.sort((a,b)=>b.lastAt-a.lastAt).slice(0,MAX_PEERS).map(r=>[hash(r.ids[0]),r]));
}
// Contexto de arranque de un chat ya existente, no importación de historial completo.
function createSyncedContext(){
 const cache=new Map(),TTL=60*60_000,WINDOW=24*60*60_000;
 return {
  async observe(messages,sock,{memoryToken,now=Date.now()}={}){
   if(typeof memoryToken!=='function')return;
   const self=unique([sock?.user?.id,sock?.user?.lid,sock?.user?.phoneNumber]);
   if(!self.length)return;
   const byId=new Map();
   for(const m of messages||[]){
    const id=bare(m?.key?.remoteJid), at=timestamp(m?.messageTimestamp), proof=m?.key?.id;
    if(!valid(id)||self.includes(id)||!proof||at<now-WINDOW||at>=now-120000)continue;
    const data=m.message;
    if(!data||data.ephemeralMessage||data.viewOnceMessage||data.viewOnceMessageV2||data.viewOnceMessageV2Extension||data.limitSharingMessage||data.editedMessage||data.extendedTextMessage?.contextInfo?.expiration)continue;
    const text=String(data.conversation||data.extendedTextMessage?.text||'').trim();
    if(!text||/^(?:#|@nexus(?:\s|[,:]|$)|\*nexus\*)/i.test(text))continue;
    if(!byId.has(id))byId.set(id,[]);
    const entries=byId.get(id);entries.push({proof,at,role:m.key.fromMe?'propietario':'interlocutor',text:text.slice(0,400)});entries.sort((a,b)=>b.at-a.at);if(entries.length>6)entries.pop();
   }
   const sorted=[...byId.entries()].sort((a,b)=>Math.max(...b[1].map(x=>x.at))-Math.max(...a[1].map(x=>x.at))).slice(0,30);
   for(const [id,entries] of sorted){
    const token=await memoryToken(id);
    if(!token){cache.delete(id);continue;}
    const prior=cache.get(id);
    const all=prior?.token===token&&prior.expiresAt>now?[...prior.entries,...entries]:entries;
    const distinct=[...new Map(all.map(x=>[x.proof,x])).values()].sort((a,b)=>a.at-b.at).slice(-6);
    cache.delete(id);cache.set(id,{token,entries:distinct,expiresAt:now+TTL});
    while(cache.size>30)cache.delete(cache.keys().next().value);
   }
  },
  read(id,token,now=Date.now()){
   const key=bare(id),row=cache.get(key);
   if(!token||!row||row.token!==token||row.expiresAt<=now){cache.delete(key);return [];}
   return row.entries.filter(x=>x.at>=now-WINDOW).map(({role,text})=>({role,text}));
  },
  clear(id){cache.delete(bare(id));}
 };
}
async function formatOwnerStats(rows,{lookup=()=>null,label=async()=>null,allowed=async()=>true,max=5,existingRows={}}={}){
 const top=[], countedIds=new Set();
 const describe=async row=>{
  let name=null;
  for(const id of row.ids){try{name=cleanName(await label(id));}catch{}if(name)break;}
  name=name||cleanName(lookup(...row.ids));
  const id=row.ids.find(x=>x.endsWith('@lid'))||row.ids[0];
  return (name?name+' ('+id+')':id);
 };
 const dateAt=at=>new Intl.DateTimeFormat('es-EC',{dateStyle:'short',timeStyle:'short',timeZone:'America/Guayaquil'}).format(at);
 for(const row of rankedRows(rows)){
  if(!await allowed(row.ids))continue;
  row.ids.forEach(id=>countedIds.add(id));
  top.push((top.length+1)+'. '+await describe(row)+' — '+row.count+' mensaje(s) manual(es) | último: '+dateAt(row.lastAt));
  if(top.length>=max)break;
 }
 const existing=[];
 for(const row of Object.values(mergeRecentChats(existingRows,[]))){
  if(top.length+existing.length>=max)break;
  if(row.ids.some(id=>countedIds.has(id))||!await allowed(row.ids))continue;
  row.ids.forEach(id=>countedIds.add(id));existing.push(await describe(row)+' | actividad: '+dateAt(row.lastAt));
 }
 if(!top.length&&!existing.length)return 'Todavía no tengo conversaciones registradas ni chats existentes disponibles de WhatsApp. Envía un mensaje manual a un chat privado habilitado (con #on o #voz on) y vuelve a consultar. No necesitas conversar con Nexus.';
 return [top.length?'📊 *Tus conversaciones más frecuentes*\n'+top.join('\n'):'📊 *Aún sin conteo manual confirmado*',existing.length?'*Otros chats existentes detectados (por actividad, no por frecuencia)*\n'+existing.map((v,i)=>(i+1)+'. '+v).join('\n'):'','Solo cuento mensajes manuales registrados desde la activación de esta función; no incluye grupos, mensajes de Nexus ni chats silenciados o con privacidad pausada. Los chats detectados no tienen un conteo histórico inventado. Hasta 200 chats recientes; no guardo el contenido en estadísticas ni infiero cercanía personal.'].filter(Boolean).join('\n\n');
}
module.exports={classifyOwnerStats,ownerConversationEvent,aggregate,rankedRows,formatOwnerStats,valid,recentChatCandidates,mergeRecentChats,timestamp,createSyncedContext};
