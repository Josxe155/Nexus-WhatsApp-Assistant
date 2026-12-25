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
async function formatOwnerStats(rows,{lookup=()=>null,label=async()=>null,allowed=async()=>true,max=5}={}){
 const top=[];
 for(const row of rankedRows(rows)){
  if(!await allowed(row.ids))continue;
  let name=null;
  for(const id of row.ids){try{name=cleanName(await label(id));}catch{}if(name)break;}
  name=name||cleanName(lookup(...row.ids));
  const id=row.ids.find(x=>x.endsWith('@lid'))||row.ids[0];
  const date=new Intl.DateTimeFormat('es-EC',{dateStyle:'short',timeStyle:'short',timeZone:'America/Guayaquil'}).format(row.lastAt);
  top.push((top.length+1)+'. '+(name?name+' ('+id+')':id)+' — '+row.count+' mensaje(s) manual(es) | último: '+date);
  if(top.length>=max)break;
 }
 if(!top.length)return 'Todavía no tengo suficientes conversaciones registradas. Solo cuento mensajes manuales nuevos en chats privados habilitados.';
 return '📊 *Tus conversaciones más frecuentes*\n'+top.join('\n')+'\n\nSolo mensajes manuales registrados desde la activación de esta función; no incluye grupos, historial antiguo, mensajes de Nexus ni chats silenciados o con privacidad pausada. Hasta 200 chats recientes; no guardo el contenido ni infiero cercanía personal.';
}
module.exports={classifyOwnerStats,ownerConversationEvent,aggregate,rankedRows,formatOwnerStats,valid};
