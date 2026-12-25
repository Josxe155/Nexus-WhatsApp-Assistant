'use strict';
// Estado interno cada 5 min; un aviso privado cada 5 h, nunca tráfico de simulación.
let connected=false, since=null, timer=null, lastWrite=null, lastError=false,runTick=null,busy=false,dirty=false,disconnectCode=null,disconnectedAt=null;
function updateConnection(open,code){
 if(!open){disconnectedAt=Date.now();disconnectCode=Number.isInteger(Number(code))&&code!=null?Number(code):null;}
 connected=!!open;
 since=connected?Date.now():null;
 if(runTick)void runTick();
}
function snapshot(){
 const mem=process.memoryUsage();
 return {connected,uptimeSeconds:Math.round(process.uptime()),memoryMiB:Math.round(mem.rss/1048576),lastWrite,lastError,since,disconnectCode,disconnectedAt};
}
function startHeartbeat({getDb,logger=console,interval=300000,notify=null,canNotify=async()=>true,noticeInterval=18000000}){
 if(timer)return;
 const tick=async()=>{
  if(busy){dirty=true;return;}
  busy=true;
  try{
   const db=await getDb();
   const s=snapshot();
   await db.ref('nexus/health/heartbeat').set({updatedAt:Date.now(),connected:s.connected,uptimeSeconds:s.uptimeSeconds,memoryMiB:s.memoryMiB,disconnectCode:s.disconnectCode,disconnectedAt:s.disconnectedAt});
   lastWrite=Date.now();lastError=false;
   if(s.connected&&notify&&await canNotify()){
    // Duradero: una única reserva por intervalo; no se reenvía un aviso incierto.
    const now=Date.now(), ref=db.ref('nexus/health/privateNotice');
    const result=await ref.transaction(old=>{
     if(!old||!Number.isFinite(old.nextAt))return {nextAt:now+noticeInterval};
     if(old.nextAt>now)return;
     return {nextAt:now+noticeInterval,claimedAt:now};
    });
    if(result.committed&&result.snapshot.val()?.claimedAt===now){
     const recovered=s.disconnectedAt?'\nÚltima desconexión observada: '+new Date(s.disconnectedAt).toLocaleString('es-EC',{timeZone:'America/Guayaquil'})+(s.disconnectCode?' (código '+s.disconnectCode+')':' (sin código confirmado)'):'';
     try{await notify('💓 *Nexus | Estado de salud*\nKataBump: proceso activo\nWhatsApp: conectado\nFirebase: operativo\nTiempo activo: '+Math.floor(s.uptimeSeconds/60)+' min'+recovered);}catch{logger.warn?.('[Salud] Aviso al registro privado sin confirmación; no se reintenta.');}
    }
   }
   logger.info?.('[Salud] Heartbeat: '+(connected?'WhatsApp conectado':'WhatsApp desconectado')+' | Firebase OK | RSS '+s.memoryMiB+' MiB.');
  }catch{lastError=true;logger.warn?.('[Salud] Heartbeat: no se pudo registrar el estado en Firebase.');}
  finally{busy=false;if(dirty){dirty=false;void tick();}}
 };
 runTick=tick;void tick();
 timer=setInterval(()=>void tick(),interval);
 timer.unref?.();
}
module.exports={updateConnection,snapshot,startHeartbeat};
