'use strict';

// Recordatorios privados y explícitos. El servicio no interpreta respuestas de IA ni
// permite indicar otro destinatario; el chat de origen siempre es el destino.
const crypto = require('node:crypto');

const PATH = 'nexus/reminders/v1';
const TIMEZONE = 'America/Guayaquil';
const MIN_DELAY = 60_000;
const MAX_DELAY = 30 * 24 * 3600_000;
const GRACE = 10 * 60_000;
const CHECK_INTERVAL = 30_000;
const RETENTION = 24 * 3600_000;
const MAX_PER_CHAT = 3;
const MAX_GLOBAL = 100;
const MAX_RECORDS = 220;
const MAX_TEXT = 240;
const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
const normalize = value => clean(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const isPrivateChat = jid => typeof jid === 'string' && /^\d+(?::\d+)?@(?:s\.whatsapp\.net|lid)$/.test(jid);
const isStoredChat=jid=>isPrivateChat(jid)||/^\d+(?:-\d+)?@g\.us$/.test(String(jid||''));
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const HELP = 'Indica el texto y la hora del recordatorio. Ejemplos: «recuérdame enviar el trabajo en 10 minutos», «recuérdame mañana a las 15:30 entregar el informe», «recuérdame el 2027-01-05 a las 8 de la mañana estudiar». Hora de Ecuador continental. Entre un minuto y 30 días.';

function isReminderRequest(text) {
  const t = normalize(text);
  return /^(?:por favor[,:]?\s+)?(?:recuerdame\b|recordame\b|hazme\s+(?:un\s+)?recordatorio\b|(?:programa|crea|pon|agrega|anota)\s+(?:un\s+)?recordatorio\b|mis\s+recordatorios\b|(?:muestra(?:me)?|lista|dime|ver|consulta)\s+(?:mis\s+)?recordatorios\b|(?:cancela|anula)\s+(?:mi\s+|el\s+|un\s+)?recordatorio\b)/i.test(t);
}

function localDay(ms) {
  const d = new Date(ms - 5 * 3600_000);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
}

function localTime(y, m, d, hour, minute) {
  if (![y,m,d,hour,minute].every(Number.isInteger) || y < 2020 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const ms = Date.UTC(y, m - 1, d, hour + 5, minute);
  const check = new Date(ms - 5*3600_000);
  return check.getUTCFullYear() === y && check.getUTCMonth()+1 === m && check.getUTCDate() === d && check.getUTCHours() === hour && check.getUTCMinutes() === minute ? ms : null;
}

function parseClock(match) {
  let hour=Number(match.groups.h), minute=Number(match.groups.min || 0);
  const part=normalize(match.groups.part).replace(/\./g,'').replace(/\s/g,'');
  if (part) {
    if (hour < 1 || hour > 12) return null;
    if (['pm','delatarde','delanoche'].includes(part)) hour=hour%12+12;
    else if (['am','delamanana','delamadrugada'].includes(part)) hour=hour%12;
    else return null;
  } else if (hour <=12 && !match.groups.min && match.groups.h.length !== 2) {
    // Las horas de una sola cifra sin minutos ni AM/PM son ambiguas.
    return null;
  }
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 ? [hour, minute] : null;
}

function parseReminderRequest(text, now = Date.now()) {
  if (!isReminderRequest(text)) return null;
  const raw = clean(text), t=normalize(raw);
  if (/^(?:por favor[,:]?\s+)?(?:mis\s+recordatorios\b|(?:muestra(?:me)?|lista|dime|ver|consulta)\s+(?:mis\s+)?recordatorios\b)/.test(t)) {
    return {action:'list'};
  }
  if (/^(?:por favor[,:]?\s+)?(?:cancela|anula)\s+(?:mi\s+|el\s+|un\s+)?recordatorio\b/.test(t)) {
    const id=t.match(/\b([a-f0-9]{12})\b/)?.[1];
    return id ? {action:'cancel',id} : {action:'help',reason:'Para cancelar, escribe «cancela recordatorio» seguido del código que aparece al consultar «mis recordatorios».'};
  }
  const lead=raw.match(/^(?:por favor[,:]?\s+)?(?:recu[eé]rdame|recordame|hazme\s+(?:un\s+)?recordatorio|(?:programa|crea|pon|agrega|anota)\s+(?:un\s+)?recordatorio)\b[,:]?\s*/i);
  if (!lead) return {action:'help',reason:HELP};
  const remaining=raw.slice(lead[0].length);
  let timing, dueAt;
  const relative=remaining.match(/\b(?:en|dentro\s+de)\s+(\d{1,4})\s*(minutos?|horas?|d[ií]as?)\b/i);
  if (relative) {
    const unit=normalize(relative[2]);
    const mult=unit.startsWith('min')?60_000:unit.startsWith('hora')?3600_000:24*3600_000;
    timing=relative;
    dueAt=now+Number(relative[1])*mult;
  } else {
    // Se admite fecha ISO, dd/mm/aaaa, hoy/mañana y hora explícita.
    const clock=/\b(?:(?:el\s+)?(?<iso>\d{4}-\d{2}-\d{2})|(?:el\s+)?(?<date>\d{1,2}\/\d{1,2}\/\d{4})|(?<day>hoy|ma[ñn]ana))?\s*(?:a\s+las?\s+)(?<h>\d{1,2})(?::(?<min>\d{2}))?\s*(?<part>am\b|pm\b|a\.\s*m\.|p\.\s*m\.|de\s+la\s+(?:ma[ñn]ana|madrugada|tarde|noche))?/i;
    const explicit=remaining.match(clock);
    if (explicit) {
      const parsed=parseClock(explicit);
      if (!parsed) return {action:'help',reason:'Especifica la hora con minutos en formato 24 horas (15:30) o indica mañana/tarde/noche (3 de la tarde).'};
      let y,m,d;
      if (explicit.groups.iso) [y,m,d]=explicit.groups.iso.split('-').map(Number);
      else if (explicit.groups.date) [d,m,y]=explicit.groups.date.split('/').map(Number);
      else [y,m,d]=localDay(now+(normalize(explicit.groups.day)==='manana'?24*3600_000:0));
      timing=explicit;
      dueAt=localTime(y,m,d,...parsed);
    }
  }
  if (!timing || !Number.isFinite(dueAt) || dueAt-now<MIN_DELAY || dueAt-now>MAX_DELAY) return {action:'help',reason:HELP};
  const before=remaining.slice(0,timing.index);
  const after=remaining.slice(timing.index+timing[0].length);
  let body=clean(before+' '+after)
    .replace(/^(?:de|para|que)\s+/i,'')
    .replace(/^[:,;.!?\s]+|[:,;.!?\s]+$/g,'');
  body=body.replace(/\s+(?:por favor|porfa)$/i,'').trim();
  if (!body || body.length>MAX_TEXT) return {action:'help',reason:'Indica un recordatorio concreto de hasta 240 caracteres junto con su hora.'};
  return {action:'schedule',body,dueAt};
}

function formatTime(ms) {
  return new Intl.DateTimeFormat('es-EC',{timeZone:TIMEZONE,dateStyle:'medium',timeStyle:'short'}).format(new Date(ms));
}

function copyRows(current, now) {
  const out={};
  for(const [id,row] of Object.entries(current && typeof current==='object'?current:{})) {
    if(!row || typeof row!=='object' || !isStoredChat(row.chatId) || !Number.isFinite(row.dueAt)) continue;
    // El historial de recordatorios es operativo y limitado, no es memoria de chat.
    if (row.state==='pending' && row.dueAt+GRACE < now) out[id]={...row,state:'expired',finishedAt:now};
    else if(row.state==='claimed' && (row.claimedAt||0)+GRACE < now) out[id]={...row,state:'uncertain',finishedAt:now};
    else if(row.state==='pending'||row.state==='claimed'||(row.finishedAt||row.createdAt||0)+RETENTION>now) out[id]=row;
  }
  return out;
}

function createReminderService({getDb,canDeliver,send,now=Date.now,logger=console,timerInterval=CHECK_INTERVAL}={}) {
  if (typeof getDb!=='function'||typeof canDeliver!=='function'||typeof send!=='function') throw new TypeError('Faltan dependencias de recordatorios.');
  let timer=null, ticking=false;
  const notified=new Map();
  const ref=async()=>(await getDb()).ref(PATH);
  const safelyEnabled=async chatId=> {
    try {return (await canDeliver(chatId))===true;}catch {return false;}
  };
  const mutate=async fn=>(await ref()).transaction(fn);
  const snapshotRows=async()=>{
    const snap=await (await ref()).get();
    return snap?.val?.()||{};
  };
  const finish=async(id,claim,state,ms)=>mutate(current=>{
    const row=current?.[id];
    if(!row||row.state!=='claimed'||row.claim!==claim)return undefined;
    return {...current,[id]:{...row,state,finishedAt:ms}};
  });

  async function handle({chatId,text,messageId,adminAuthorized=false}={}) {
    if(!isPrivateChat(chatId)&&!(adminAuthorized&&isStoredChat(chatId)))return null;
    if(adminAuthorized&&!await safelyEnabled(chatId))return null;
    const receivedAt=now();
    const parsed=parseReminderRequest(text,receivedAt);
    if(!parsed)return null;
    if(parsed.action==='help')return {action:'help',text:parsed.reason};
    try {
      if(parsed.action==='list'){
        const rows=copyRows(await snapshotRows(),receivedAt);
        const entries=Object.values(rows).filter(r=>r.chatId===chatId&&r.state==='pending').sort((a,b)=>a.dueAt-b.dueAt);
        return {action:'list',text:entries.length?'📋 Tus recordatorios pendientes (hora de Ecuador continental):\n'+entries.map(r=>'• '+r.body+' — '+formatTime(r.dueAt)+' · código '+r.id).join('\n'):'No tienes recordatorios pendientes en este chat.'};
      }
      if(parsed.action==='cancel'){
        const result=await mutate(current=>{
          const row=current?.[parsed.id];
          if(!row||row.chatId!==chatId||row.state!=='pending')return undefined;
          return {...current,[parsed.id]:{...row,state:'cancelled',finishedAt:receivedAt}};
        });
        return {action:'cancel',text:result.committed?'✅ Recordatorio cancelado.':'No encontré ese recordatorio pendiente en este chat.'};
      }
      if(!await safelyEnabled(chatId))return {action:'paused',text:'Los recordatorios están pausados por el modo actual o el silencio de este chat.'};
      // Baileys aporta un identificador estable. Si no lo hay, no se agenda:
      // así un reenvío ambiguo jamás duplica un recordatorio.
      if(typeof messageId!=='string'||!messageId.trim()||messageId.length>180)return {action:'error',text:'No pude identificar este mensaje de forma segura. Vuelve a enviar el recordatorio.'};
      const id=hash(chatId+'\0'+messageId).slice(0,12);
      const eventDigest=hash(chatId+'\0'+messageId);
      const confirmationKey=chatId+'\0'+id;
      if(notified.has(confirmationKey))return {action:'duplicate',text:null};
      const result=await mutate(current=>{
        const rows=copyRows(current,receivedAt);
        if(rows[id])return undefined;
        const pending=Object.values(rows).filter(r=>r.state==='pending'||r.state==='claimed');
        if(pending.filter(r=>r.chatId===chatId).length>=MAX_PER_CHAT||pending.length>=MAX_GLOBAL||Object.keys(rows).length>=MAX_RECORDS)return undefined;
        return {...rows,[id]:{id,chatId,body:parsed.body,dueAt:parsed.dueAt,createdAt:receivedAt,eventDigest,state:'pending'}};
      });
      if(!result.committed){
        const existing=result.snapshot?.val?.()?.[id] || (await snapshotRows())[id];
        if(existing?.eventDigest===eventDigest&&existing?.chatId===chatId)return {action:'duplicate',text:null};
        return {action:'limit',text:'Alcanzaste el límite de recordatorios pendientes. Consulta «mis recordatorios» y cancela uno si lo necesitas.'};
      }
      notified.set(confirmationKey,receivedAt);
      for(const key of notified.keys())if(notified.size>MAX_RECORDS||receivedAt-notified.get(key)>RETENTION)notified.delete(key);
      return {action:'scheduled',text:'✅ Recordatorio programado en este chat:\n'+parsed.body+'\n'+formatTime(parsed.dueAt)+' (hora de Ecuador continental).\nCódigo: '+id};
    }catch {
      logger.warn?.('[NWA recordatorios] Operación no confirmada; no se realizará un reintento automático.');
      return {action:'error',text:'No pude confirmar el recordatorio. Consulta «mis recordatorios» antes de intentarlo otra vez.'};
    }
  }

  async function tick() {
    if(ticking)return false;
    ticking=true;
    try {
      const at=now();
      const raw=await snapshotRows();
      const rows=copyRows(raw,at);
      if (Object.keys(raw).length!==Object.keys(rows).length || Object.entries(rows).some(([id,row])=>row.state!==raw[id]?.state)) {
        await mutate(current=>copyRows(current,now()));
      }
      const due=Object.values(rows).filter(r=>r.state==='pending'&&r.dueAt<=at&&r.dueAt+GRACE>=at).sort((a,b)=>a.dueAt-b.dueAt);
      // Mantener el orden dentro de cada chat y limitar la presión sobre Firebase.
      const chats = new Map();
      for (const row of due) {
        if (!chats.has(row.chatId)) chats.set(row.chatId, []);
        chats.get(row.chatId).push(row);
      }
      async function deliver(row) {
        if(!await safelyEnabled(row.chatId))return false;
        const claim=crypto.randomBytes(16).toString('hex');
        const claimedAt=now();
        const result=await mutate(current=>{
          const candidate=current?.[row.id];
          if(!candidate||candidate.state!=='pending'||candidate.chatId!==row.chatId||candidate.dueAt>claimedAt||candidate.dueAt+GRACE<claimedAt)return undefined;
          return {...current,[row.id]:{...candidate,state:'claimed',claim,claimedAt}};
        });
        if(!result.committed)return false;
        // El claim precede al envío. Ante desconexión, timeout o reinicio no
        // se reenvía: preferimos una entrega incierta a un duplicado.
        if(!await safelyEnabled(row.chatId)){
          await finish(row.id,claim,'suppressed',now());return false;
        }
        try {
          const sent=await send(row.chatId,{text:'🔔 *Nexus · Recordatorio solicitado por ti*\n'+row.body});
          const confirmed=sent===true||Boolean(sent?.key?.id);
          await finish(row.id,claim,confirmed?'sent':sent===false?'failed':'uncertain',now());
          return confirmed;
        }catch {
          await finish(row.id,claim,'uncertain',now());
          return false;
        }
      }
      let delivered = false;
      const pending = chats.values();
      async function worker() {
        for (const queue of pending) {
          for (const row of queue) {
            try {
              if (await deliver(row)) delivered = true;
            } catch {
              logger.warn?.('[Recordatorios] No se confirmó la operación en Firebase.');
            }
          }
        }
      }
      await Promise.all(Array.from({length: Math.min(3, chats.size)}, worker));
      return delivered;
    }catch {
      logger.warn?.('[NWA recordatorios] No se pudo comprobar la cola; se mantiene el envío pausado.');
      return false;
    }finally{ticking=false;}
  }

  async function transferOwnerReminders(aliases,dest){
    if(!/^\d+(?:-\d+)?@g\.us$/.test(String(dest||''))||!await safelyEnabled(dest))return false;
    const valid=new Set((aliases||[]).filter(isPrivateChat).map(j=>j.replace(/:\d+@/,'@')));
    const result=await mutate(current=>{
      const rows=copyRows(current,now());
      for(const [id,row] of Object.entries(rows))if(row.state==='pending'&&valid.has(row.chatId.replace(/:\d+@/,'@')))rows[id]={...row,chatId:dest};
      return rows;
    });
    return result.committed===true;
  }
  function start(){
    if(timer)return;
    timer=setInterval(()=>{void tick();},Math.max(CHECK_INTERVAL,timerInterval));
    timer.unref?.();
  }
  function stop(){if(timer)clearInterval(timer);timer=null;}

  return {handle,tick,start,stop,transferOwnerReminders};
}

module.exports={createReminderService,parseReminderRequest,isReminderRequest,formatTime,PATH};
