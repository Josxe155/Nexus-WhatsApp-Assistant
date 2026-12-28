'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAdminGroup } = require('../services/admin-group');
const { installSendLimiter } = require('../utils/sendLimiter');

const jid = '111@g.us', other = '222@g.us', me = '123@s.whatsapp.net';
const command = (remoteJid, fromMe = true) => ({ key: { remoteJid, fromMe } });

function fixture({ legacy = null, pinnedGroup = '' } = {}) {
  let data = legacy ? { privateGroup: legacy } : {};
  let members = [{ id: me }];
  let reads = 0;
  const sent = [];
  const db = { ref: path => {
    assert.equal(path, 'nexus/admin');
    return {
      child: key => ({ get: async () => ({ val: () => data[key] ?? null }) }),
      transaction: async update => {
        const next = update(structuredClone(data));
        if (next === undefined) return { committed: false };
        data = next;
        return { committed: true, snapshot: { val: () => data } };
      },
    };
  } };
  const sock = {
    ev: new EventEmitter(),
    user: { id: me },
    groupMetadata: async id => {
      reads++;
      return { id, subject: 'Un nombre cualquiera', participants: members };
    },
    sendMessage: async (id, content) => {
      sent.push({ id, content });
      return { key: { id: 'test' } };
    },
    relayMessage: async () => {},
  };
  const restart = () => {
    const group = createAdminGroup({ getDb: async () => db, logger: { info() {} }, pinnedGroup });
    group.attach(sock);
    return group;
  };
  return { group: restart(), restart, sock, sent, reads: () => reads,
    setMembers: value => { members = value; },
    setBound: value => { data.privateGroup = value; },
    getPin: () => data.privateGroupPin,
  };
}

test('solo el dueño vincula un grupo de un único integrante y el primero queda fijo', async () => {
  const f = fixture();
  assert.equal(await f.group.destination(f.sock), null);
  assert.equal(await f.group.register(f.sock, command(jid, false)), false);
  f.setMembers([{ id: me }, { id: '456@s.whatsapp.net' }]);
  assert.equal(await f.group.register(f.sock, command(jid)), false);
  f.setMembers([{ id: me }]);
  assert.equal(await f.group.register(f.sock, command(jid)), true);
  assert.equal(await f.group.destination(f.sock), jid);
  assert.equal(await f.group.register(f.sock, command(other)), false);
  assert.equal(f.getPin(), jid);
});

test('migra un grupo anterior y el anclaje sobrevive a reinicios y cambios del vínculo', async () => {
  const f = fixture({ legacy: jid });
  await f.group.send(f.sock, { text: 'estado' });
  assert.equal(f.getPin(), jid);
  f.setBound(other);
  const restarted = f.restart();
  assert.equal(await restarted.destination(f.sock), null);
  assert.equal(await restarted.register(f.sock, command(other)), false);
  await assert.rejects(restarted.send(f.sock, { text: 'dato privado' }, other));
  f.setBound(null);
  assert.equal(await restarted.register(f.sock, command(other)), false);
  assert.equal(f.sent.length, 1);
});

test('sin grupo verificado no envía y el ID privado configurado restringe el primer registro', async () => {
  const f = fixture({ pinnedGroup: jid });
  await assert.rejects(f.group.send(f.sock, { text: 'estado' }));
  assert.equal(await f.group.register(f.sock, command(other)), false);
  assert.equal(await f.group.register(f.sock, command(jid)), true);
  await assert.rejects(f.group.send(f.sock, { text: 'estado' }, other));
  assert.equal(f.sent.length, 0);
});

test('si cambia la membresía mientras el aviso espera el socket, el envío queda bloqueado', async () => {
  const f = fixture({ legacy: jid });
  assert.equal(await f.group.destination(f.sock), jid);
  let release;
  let reached;
  const waiting = new Promise(resolve => { reached = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  installSendLimiter(f.sock, async run => {
    reached();
    await hold;
    return run(f.sock);
  });
  const sent = f.group.send(f.sock, { text: 'dato privado' }, jid);
  await waiting;
  f.setMembers([{ id: me }, { id: '456@s.whatsapp.net' }]);
  f.sock.ev.emit('group-participants.update', { id: jid });
  release();
  await assert.rejects(sent, /Grupo administrativo no verificado/);
  assert.equal(f.sent.length, 0);
  assert.ok(f.reads() >= 2);
});
