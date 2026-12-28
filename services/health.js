'use strict';
// Estado interno cada 5 min; un aviso privado cada 5 h, nunca tráfico de simulación.
let connected=false, since=null, timer=null, lastWrite=null, lastError=false,runTick=null,busy=false,dirty=false,disconnectCode=null,disconnectedAt=null;
function updateConnection(open,code){
 if(!open){disconnectedAt=Date.now();disconnectCode=Number.isInteger(Number(code))&&code!=null?Number(code):null;}
 connected=!!open;
 since=connected?Date.now():null;
 if(runTick)void runTick();
}
function formatUptime(seconds){
 const minutes=Math.floor(seconds/60);
 return Math.floor(minutes/60)+' h '+String(minutes%60).padStart(2,'0')+' min';
}
function snapshot(){
 const mem=process.memoryUsage();
 const uptimeSeconds=Math.floor(process.uptime());
 return {connected,uptimeSeconds,uptimeFormatted:formatUptime(uptimeSeconds),memoryMiB:Math.round(mem.rss/1048576),lastWrite,lastError,since,disconnectCode,disconnectedAt};
}
function startHeartbeat({getDb,logger=console,interval=300000,notify=null,canNotify=async()=>true,noticeInterval=18000000,checkFirestore}){
 if(timer)return;
 let noticeError = false;
 async function sendHealthNotice(db, s) {
  // Duradero: una única reserva por intervalo; no se reenvía un aviso incierto.
  const now = Date.now();
  const result = await db.ref('nexus/health/privateNotice').transaction(old => {
   if (!old || !Number.isFinite(old.nextAt)) return { nextAt: now + noticeInterval };
   if (old.nextAt > now) return;
   return { nextAt: now + noticeInterval, claimedAt: now };
  });
  if (!result.committed || result.snapshot.val()?.claimedAt !== now) return;

  let firestore = 'sin verificar';
  if (checkFirestore) {
   let timeout;
   try {
    await Promise.race([checkFirestore(), new Promise((_, reject) => {
     timeout = setTimeout(() => reject(new Error('Plazo agotado')), 5000);
     timeout.unref?.();
    })]);
    firestore = 'OK';
   } catch {
    firestore = 'sin confirmación';
   } finally {
    clearTimeout(timeout);
   }
  }
  const lines = [
   '💓 *Nexus | Estado de salud*',
   '🟢 KataBump: proceso activo',
   '📱 WhatsApp: ' + (connected ? 'conectado' : 'desconectado'),
   '🔥 Realtime Database: OK',
   '🗂️ Firestore: ' + firestore,
   '⏱️ Tiempo activo: ' + s.uptimeFormatted,
   '💾 Memoria RSS: ' + s.memoryMiB + ' MiB',
  ];
  if (disconnectedAt) {
   const date = new Date(disconnectedAt).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' });
   lines.push('Última desconexión observada: ' + date + (disconnectCode ? ' (código ' + disconnectCode + ')' : ' (sin código confirmado)'));
  }
  await notify(lines.join('\n'));
 }
 const tick=async()=>{
  if(busy){dirty=true;return;}
  busy=true;
  try{
   const db=await getDb();
   const s=snapshot();
   await db.ref('nexus/health/heartbeat').set({updatedAt:Date.now(),connected:s.connected,uptimeSeconds:s.uptimeSeconds,uptimeFormatted:s.uptimeFormatted,memoryMiB:s.memoryMiB,disconnectCode:s.disconnectCode,disconnectedAt:s.disconnectedAt});
   lastWrite=Date.now();
   if(lastError)logger.info?.('[Salud] Escritura del heartbeat en Realtime Database recuperada.');
   lastError=false;
   if (s.connected && notify) {
    try {
     if (await canNotify()) await sendHealthNotice(db, s);
     noticeError = false;
    } catch {
     if (!noticeError) logger.warn?.('[Salud] No se pudo preparar o entregar el aviso al registro.');
     noticeError = true;
    }
   }
  }catch{
   if(!lastError)logger.warn?.('[Salud] No se pudo registrar el heartbeat en Realtime Database.');
   lastError=true;
  }
  finally{busy=false;if(dirty){dirty=false;void tick();}}
 };
 runTick=tick;void tick();
 timer=setInterval(()=>void tick(),interval);
 timer.unref?.();
}
module.exports={updateConnection,snapshot,startHeartbeat};
