'use strict';
// Señales objetivas de volumen/repetición; jamás se clasifica a una persona por sus opiniones.
const {createHash}=require('node:crypto');
const {loadExceptions,number,mappedNumber}=require('./call-policy');
const bare=x=>String(x||'').replace(/:\d+@/,'@');
const privateId=j=>/^\d+@(?:s\.whatsapp\.net|lid)$/.test(j);
function createSpamProtection({load=loadExceptions,resolve=mappedNumber,now=()=>Date.now(),maxChats=128}={}){
 const chats=new Map(),WINDOW=30_000,PAUSE=10*60_000;
 function observe(message,{body='',media=false}={}){
  const key=message?.key||{},actual=bare(key.remoteJid);
  if(key.fromMe||!privateId(actual)||!key.id||typeof key.id!=='string'||key.id.length>180)return null;
  const ids=[...new Set([actual,bare(key.remoteJidAlt)].filter(privateId))];
  const exceptions=load();if(!exceptions)return null;
  const numbers=[...new Set(ids.map(id=>number(id)||resolve(id)).filter(Boolean))];
  // Sin un número inequívoco no automatizar el silencio: podría ser el contacto protegido.
  if(numbers.length!==1||exceptions.has(numbers[0]))return null;
  const text=String(body||'').trim();if((!text&&!media)||text.startsWith('#'))return null;
  const time=now(),stamp=Number(message.messageTimestamp?.toNumber?.()??message.messageTimestamp);
  const at=stamp>1e12?stamp:stamp*1000;
  if(!Number.isFinite(at)||Math.abs(time-at)>120000)return null;
  const identity=numbers[0],row=chats.get(identity)||{events:[],pausedUntil:0};
  chats.delete(identity);chats.set(identity,row);
  while(chats.size>maxChats)chats.delete(chats.keys().next().value);
  if(row.pausedUntil>time)return null;
  row.events=row.events.filter(e=>e.at>time-WINDOW);
  if(row.events.some(e=>e.id===key.id))return null;
  const fingerprint=text?createHash('sha256').update(text.toLowerCase().replace(/\s+/g,' ')).digest('hex'):null;
  row.events.push({id:key.id,at:time,fingerprint});row.events=row.events.slice(-30);
  const rapid=row.events.filter(e=>e.at>=time-15000).length;
  const repeated=fingerprint?row.events.filter(e=>e.fingerprint===fingerprint).length:0;
  if(rapid<15&&repeated<8)return null;
  row.pausedUntil=time+PAUSE;row.events=[];
  return {ids:[...new Set([...ids,numbers[0]+'@s.whatsapp.net'])],until:row.pausedUntil,reason:rapid>=15?'ráfaga de mensajes':'repetición de mensajes'};
 }
 return {observe};
}
module.exports={createSpamProtection};
