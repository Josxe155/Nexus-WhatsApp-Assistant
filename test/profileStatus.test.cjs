'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { updateAssistantProfileStatus, LABELS } = require('../utils/profileStatus');

test('actualiza la biografía al estado indicado y no repite el mismo estado en el socket', async () => {
  const calls = [];
  const sock = { async updateProfileStatus(value) { calls.push(value); } };
  assert.equal(await updateAssistantProfileStatus(sock, true), true);
  assert.equal(await updateAssistantProfileStatus(sock, true), true);
  assert.deepEqual(calls, [LABELS.on]);
});

test('un fallo de biografía no genera reintentos automáticos', async () => {
  let calls = 0;
  const sock = { async updateProfileStatus() { calls++; throw new Error('fallo simulado'); } };
  const logger = { warn() {} };
  assert.equal(await updateAssistantProfileStatus(sock, false, logger), false);
  assert.equal(await updateAssistantProfileStatus(sock, false, logger), false);
  assert.equal(calls, 1);
});


test('serializa transiciones para que una actualización antigua no sobrescriba la más reciente', async () => {
  const calls = [];
  let release;
  const sock = {
    async updateProfileStatus(value) {
      calls.push(value);
      if (calls.length === 1) await new Promise(resolve => { release = resolve; });
    },
  };
  const first = updateAssistantProfileStatus(sock, false, console, true);
  const second = updateAssistantProfileStatus(sock, true, console, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [LABELS.off]);
  release();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.deepEqual(calls, [LABELS.off, LABELS.on]);
});


test('un comando explícito puede reintentar el estado tras un fallo inicial, sin reintentos automáticos', async () => {
  let calls = 0;
  let shouldFail = true;
  const sock = {
    async updateProfileStatus() {
      calls++;
      if (shouldFail) throw new Error('fallo inicial');
    },
  };
  const logger = { warn() {} };
  assert.equal(await updateAssistantProfileStatus(sock, true, logger), false);
  assert.equal(await updateAssistantProfileStatus(sock, true, logger), false);
  assert.equal(calls, 1, 'la reconexión no debe reintentar automáticamente');
  shouldFail = false;
  assert.equal(await updateAssistantProfileStatus(sock, true, logger, true), true);
  assert.equal(calls, 2, 'el comando explícito debe permitir un intento manual');
  assert.equal(await updateAssistantProfileStatus(sock, true, logger), true);
  assert.equal(calls, 2, 'después del éxito no debe repetir la misma actualización');
});

test('consulta de biografía verifica únicamente el número vinculado y distingue un resultado vacío',async()=>{
 const {readAssistantProfileStatus}=require('../utils/profileStatus');
 const calls=[];
 const sock={user:{id:'100:1@s.whatsapp.net'},fetchStatus:async jid=>{calls.push(jid);return [{id:jid,status:{status:LABELS.on}}]}};
 assert.deepEqual(await readAssistantProfileStatus(sock),{available:true,status:LABELS.on});
 assert.deepEqual(calls,['100@s.whatsapp.net']);
 sock.fetchStatus=async()=>[{status:{status:null}}];
 assert.deepEqual(await readAssistantProfileStatus(sock),{available:true,status:''});
 sock.fetchStatus=async()=>undefined;
 assert.deepEqual(await readAssistantProfileStatus(sock),{available:false});
});
