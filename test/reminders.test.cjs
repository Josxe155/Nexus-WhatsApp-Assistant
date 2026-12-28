'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createReminderService, parseReminderRequest, isReminderRequest, PATH } = require('../services/reminders');

const JID='12345@s.whatsapp.net', OTHER='54321@lid', GROUP='12345@g.us';
const BASE=Date.UTC(2026,11,25,15,0);
const clone=v=>JSON.parse(JSON.stringify(v));
function setup() {
  let current={}, clock=BASE, sent=[], enabled=true, muted=new Set(), sendError=false;
  const snapshot=()=>({val:()=>clone(current)});
  const db={
    ref(path){
      assert.equal(path,PATH);
      return {
        async get(){return snapshot();},
        async transaction(fn){
          const next=fn(clone(current));
          if(next===undefined)return {committed:false,snapshot:snapshot()};
          current=clone(next);return {committed:true,snapshot:snapshot()};
        }
      };
    }
  };
  const deps={
    getDb:async()=>db, now:()=>clock,
    canDeliver:async jid=>enabled&&!muted.has(jid),
    send:async(jid,payload)=>{sent.push({jid,payload});if(sendError)throw Error('ambiguous transmission');return true;},
    logger:{warn(){}}
  };
  const create=()=>createReminderService(deps);
  const service=create();
  return { deps,service,create,sent, rows:()=>clone(current), time:ms=>clock=ms,
    enable:v=>enabled=v,mute:jid=>muted.add(jid),unmute:jid=>muted.delete(jid), fail:()=>sendError=true,
    async schedule(chatId=JID,id='m1',text='recuérdame estudiar en 2 minutos'){
      return service.handle({chatId,text,messageId:id});
    }
  };
}

test('recognizes explicit natural-language Spanish requests, not arbitrary discussion',()=>{
  assert.equal(isReminderRequest('Recuérdame comprar pan en 10 minutos'),true);
  assert.equal(isReminderRequest('programa un recordatorio mañana a las 15:30 estudiar'),true);
  assert.equal(isReminderRequest('me dijo que recuerde un recordatorio'),false);
  assert.equal(parseReminderRequest('¿cómo funcionan los recordatorios?',BASE),null);
  assert.equal(parseReminderRequest('mis recordatorios',BASE).action,'list');
  assert.equal(parseReminderRequest('cancela recordatorio 123456abcdef',BASE).id,'123456abcdef');
});
test('parses relative and Ecuador mainland absolute dates, validates ambiguous and past times',()=>{
  assert.deepEqual(parseReminderRequest('Recuérdame comprar pan en 10 minutos',BASE),{
    action:'schedule',body:'comprar pan',dueAt:BASE+600000
  });
  assert.deepEqual(parseReminderRequest('Recuérdame mañana a las 3 de la tarde tomar agua',BASE),{
    action:'schedule',body:'tomar agua',dueAt:Date.UTC(2026,11,26,20)
  });
  assert.deepEqual(parseReminderRequest('programa un recordatorio el 2027-01-05 a las 8 de la mañana estudiar',BASE),{
    action:'schedule',body:'estudiar',dueAt:Date.UTC(2027,0,5,13)
  });
  assert.equal(parseReminderRequest('recuérdame a las 3 estudiar',BASE).action,'help');
  assert.equal(parseReminderRequest('recuérdame hoy a las 09:00 estudiar',BASE).action,'help');
  assert.equal(parseReminderRequest('recuérdame el 2027-02-31 a las 15:30 estudiar',BASE).action,'help');
  assert.equal(parseReminderRequest('recuérdame estudiar en 31 días',BASE).action,'help');
});
test('only private chat, explicit sender chat, stable event id, max three reminders per chat',async()=>{
  const f=setup();
  assert.equal(await f.schedule(GROUP),null);
  assert.equal((await f.service.handle({chatId:JID,text:'recuérdame estudiar en 2 minutos'})).action,'error');
  assert.equal((await f.schedule(JID,'m1')).action,'scheduled');
  assert.deepEqual(await f.schedule(JID,'m1'),{action:'duplicate',text:null});
  assert.equal((await f.schedule(JID,'m2')).action,'scheduled');
  assert.equal((await f.schedule(JID,'m3')).action,'scheduled');
  assert.equal((await f.schedule(JID,'m4')).action,'limit');
  assert.equal((await f.schedule(OTHER,'m1','recuérdame otra cosa en 2 minutos')).action,'scheduled');
  const list=await f.service.handle({chatId:JID,text:'mis recordatorios'});
  assert.ok(list.text.includes('estudiar'));
  assert.ok(!list.text.includes('otra cosa'));
});
test('cancellation is scoped to requesting chat; cancellation survives restart',async()=>{
  const f=setup();
  await f.schedule();
  const id=Object.keys(f.rows())[0];
  const cancel=other=>f.service.handle({chatId:other,text:'cancela recordatorio '+id});
  assert.match((await cancel(OTHER)).text,/No encontré/);
  assert.match((await cancel(JID)).text,/cancelado/);
  assert.equal(f.rows()[id].state,'cancelled');
  f.time(BASE+120000);
  assert.equal(await f.create().tick(),false);
  assert.equal(f.sent.length,0);
});
test('each due reminder is atomically claimed before delivering, with no repeat after restart',async()=>{
  const f=setup();
  await f.schedule();
  await f.schedule(JID,'m2','recuérdame comer en 2 minutos');
  await f.schedule(OTHER,'m3','recuérdame leer en 2 minutos');
  assert.equal(await f.service.tick(),false);
  f.time(BASE+120000);
  assert.equal(await f.service.tick(),true);
  assert.equal(f.sent.length,3);
  assert.equal(f.sent.filter(m=>m.jid===OTHER).length,1);
  const own=f.sent.filter(m=>m.jid===JID);
  assert.match(own[0].payload.text,/Nexus.*Recordatorio solicitado por ti[\s\S]*estudiar/);
  assert.match(own[1].payload.text,/comer/);
  assert.equal(await f.create().tick(),false);
  assert.equal(f.sent.length,3);
});
test('mute or global off prevents delivery; expired paused reminders are not delivered on resume',async()=>{
  const f=setup();
  await f.schedule();
  f.mute(JID);
  f.time(BASE+120000);
  assert.equal(await f.service.tick(),false);
  assert.equal(f.sent.length,0);
  f.unmute(JID);f.enable(false);
  assert.equal(await f.service.tick(),false);
  assert.equal((await f.schedule(JID,'m2')).action,'paused');
  f.time(BASE+120000+11*60000);f.enable(true);
  assert.equal(await f.service.tick(),false);
  assert.equal(f.sent.length,0);
  assert.equal(Object.values(f.rows())[0].state,'expired');
});
test('ambiguous send failure is not retried',async()=>{
  const f=setup();
  await f.schedule();f.time(BASE+120000);f.fail();
  assert.equal(await f.service.tick(),false);assert.equal(f.sent.length,1);
  assert.equal(Object.values(f.rows())[0].state,'uncertain');
  assert.equal(await f.create().tick(),false);
  assert.equal(f.sent.length,1);
});

test('migración del propietario mantiene recordatorios ajenos separados',async()=>{
 const f=setup();await f.schedule(JID,'own');await f.schedule(OTHER,'other','recuérdame leer en 3 minutos');
 assert.equal(await f.service.transferOwnerReminders([JID],GROUP),true);
 assert.equal(Object.values(f.rows()).find(r=>r.body==='estudiar').chatId,GROUP);
 assert.equal(Object.values(f.rows()).find(r=>r.body==='leer').chatId,OTHER);
 assert.match((await f.service.handle({chatId:GROUP,text:'mis recordatorios',adminAuthorized:true})).text,/estudiar/);
 assert.equal(await f.service.handle({chatId:GROUP,text:'mis recordatorios'}),null);
});

test('30 chats simultáneos, máximo tres envíos activos y ningún duplicado',async()=>{
  const f=setup();
  for(let i=0;i<30;i++) await f.schedule((10000+i)+'@lid','m'+i);
  f.time(BASE+120000);
  let active=0, peak=0;
  const seen=new Set();
  const service=createReminderService({...f.deps,send:async jid=>{
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    seen.add(jid);
    return true;
  }});
  assert.deepEqual(await Promise.all([service.tick(),service.tick()]),[true,false]);
  assert.equal(peak,3);
  assert.equal(seen.size,30);
  assert.equal(await f.create().tick(),false);
  assert.ok(Object.values(f.rows()).every(row=>row.state==='sent'));
});
