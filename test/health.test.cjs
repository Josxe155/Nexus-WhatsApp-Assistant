'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
test('heartbeat registra estado, avisa solamente cada 5 horas y no repite el aviso',async()=>{
 const health=require('../services/health');const writes=[],notices=[];let pending;
 const realNow=Date.now;let now=1700000000000;Date.now=()=>now;
 try {
 const getDb=async()=>({ref:path=>({set:async value=>writes.push({path,value}),transaction:async fn=>{
 const value=fn(pending);if(value===undefined)return {committed:false,snapshot:{val:()=>pending}};
 pending=value;return {committed:true,snapshot:{val:()=>pending}};
 }})});
 health.startHeartbeat({getDb,notify:async text=>notices.push(text),logger:{info(){},warn(){}}});
 await new Promise(r=>setImmediate(r));
 health.updateConnection(true);await new Promise(r=>setImmediate(r));
 assert.equal(writes.at(-1).path,'nexus/health/heartbeat');
 assert.equal(writes.at(-1).value.connected,true);
 assert.ok(health.snapshot().lastWrite);assert.equal(notices.length,0);
 now+=18000000-1;health.updateConnection(true);await new Promise(r=>setImmediate(r));
 assert.equal(notices.length,0);
 now++;health.updateConnection(true);await new Promise(r=>setImmediate(r));
 assert.equal(notices.length,1);assert.match(notices[0],/KataBump: proceso activo/);
 health.updateConnection(true);await new Promise(r=>setImmediate(r));
 assert.equal(notices.length,1);
 health.updateConnection(false,408);await new Promise(r=>setImmediate(r));
 assert.equal(writes.at(-1).value.disconnectCode,408);
 }finally {Date.now=realNow;}
});
