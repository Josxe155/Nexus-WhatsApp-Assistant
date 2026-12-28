'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
test('heartbeat registra estado, avisa solamente cada 5 horas y no repite el aviso',async()=>{
 const health=require('../services/health');const writes=[],notices=[],logs=[];let pending;
 const realNow=Date.now,realUptime=process.uptime;let now=1700000000000,uptime=59.9;Date.now=()=>now;process.uptime=()=>uptime;
 try {
 const getDb=async()=>({ref:path=>({set:async value=>writes.push({path,value}),transaction:async fn=>{
 const value=fn(pending);if(value===undefined)return {committed:false,snapshot:{val:()=>pending}};
 pending=value;return {committed:true,snapshot:{val:()=>pending}};
 }})});
 health.startHeartbeat({getDb,notify:async text=>notices.push(text),checkFirestore:async()=>{},logger:{info:text=>logs.push(text),warn:text=>logs.push(text)}});
 await new Promise(r=>setImmediate(r));
 health.updateConnection(true);await new Promise(r=>setImmediate(r));
 assert.equal(writes.at(-1).path,'nexus/health/heartbeat');
 assert.equal(writes.at(-1).value.connected,true);
 assert.equal(writes.at(-1).value.uptimeSeconds,59);
 assert.equal(writes.at(-1).value.uptimeFormatted,'0 h 00 min');
 uptime=60;assert.equal(health.snapshot().uptimeFormatted,'0 h 01 min');
 uptime=3599.9;assert.equal(health.snapshot().uptimeFormatted,'0 h 59 min');
 uptime=3600;assert.equal(health.snapshot().uptimeFormatted,'1 h 00 min');
 uptime=25*3600+7*60+59;assert.equal(health.snapshot().uptimeFormatted,'25 h 07 min');
 assert.ok(health.snapshot().lastWrite);assert.equal(notices.length,0);
 now+=18000000-1;health.updateConnection(true);await new Promise(r=>setImmediate(r));
 assert.equal(notices.length,0);
 now++;health.updateConnection(true);await new Promise(r=>setImmediate(r));
 assert.equal(notices.length,1);assert.match(notices[0],/KataBump: proceso activo/);
 assert.match(notices[0],/Realtime Database: OK/);assert.match(notices[0],/Firestore: OK/);
 assert.match(notices[0],/Tiempo activo: 25 h 07 min/);
 assert.equal(writes.at(-1).value.uptimeFormatted,'25 h 07 min');
 assert.match(notices[0],/Memoria RSS: \d+ MiB/);assert.deepEqual(logs,[]);
 health.updateConnection(true);await new Promise(r=>setImmediate(r));
 assert.equal(notices.length,1);
 health.updateConnection(false,408);await new Promise(r=>setImmediate(r));
 assert.equal(writes.at(-1).value.disconnectCode,408);
 assert.equal(writes.at(-1).value.uptimeFormatted,'25 h 07 min');
 // Tras reiniciar el proceso, el uptime vuelve a cero; no depende de la conexión.
 uptime=0;assert.equal(health.snapshot().uptimeFormatted,'0 h 00 min');
 }finally {Date.now=realNow;process.uptime=realUptime;}
});
