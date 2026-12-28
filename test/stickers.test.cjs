'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { Image } = require('node-webpmux');
const { checkRateLimit, shouldNotifyLimit, rateLimitMessage } = require('../utils/rateLimit');

function loadWith(file, dependencies) {
  const filename = require.resolve(file);
  const localRequire = createRequire(filename);
  const mod = { exports: {} };
  const load = vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', 'module', '__dirname'], { filename });
  load(id => dependencies[id] ?? localRequire(id), mod, path.dirname(filename));
  return mod.exports;
}

test('el límite de conversiones pesadas se aplica sin consumir stickers', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const check = () => checkRateLimit('quota-test', { heavy: true, sticker: false });
  for (let i = 0; i < 6; i++) {
    assert.equal(check().limited, false);
    if (i < 5) now += 5000;
  }
  now += 2000;
  const wait = check();
  assert.equal(wait.reason, 'heavyCooldown');
  now += wait.remaining * 1000;
  const refusal = check();
  assert.equal(refusal.reason, 'heavy');
  assert.equal(shouldNotifyLimit(refusal), true);
  assert.match(rateLimitMessage(refusal), /6 conversiones por minuto/);
  assert.equal(shouldNotifyLimit(check()), false);
  now += 60000;
  assert.equal(check().limited, false);
});

test('un fallo al crear temporales avisa y libera el cupo de conversión en cada intento', async () => {
  let storageFull = true;
  const plugin = loadWith('../plugins/stickers', {
    '../utils/logger': { info() {}, error() {} },
    '../utils/linkMedia': {},
    '../utils/common': {
      ...require('../utils/common'),
      filepathTemp() {
        if (storageFull) throw Object.assign(new Error('disco lleno'), { code: 'ENOSPC' });
        return 'temporal-de-prueba';
      },
    },
    fs: { existsSync: () => false, promises: { unlink: async () => {} } },
    '../utils/downloadFile': {
      downloadToFile: async () => { throw Object.assign(new Error(), { userMsg: 'descarga iniciada' }); },
    },
    '../utils/soundSticker': {},
  });
  const replies = [];
  const sock = { sendMessage: async () => {} };
  const send = () => plugin.handler({ key: { remoteJid: 'chat' }, message: { videoMessage: { caption: '#s+a' } } },
    sock, text => replies.push(text));
  for (let i = 0; i < 30; i++) await send();
  assert.equal(replies.length, 30);
  assert.ok(replies.every(text => text.includes('espacio')));
  storageFull = false;
  await send();
  assert.equal(replies.at(-1), 'descarga iniciada');
});

test('el mensaje enviado contiene un sticker con sus dimensiones reales y su pista de audio', async () => {
  const { proto, generateWAMessageContent, normalizeMessageContent } = await import('@whiskeysockets/baileys');
  const { sendSoundSticker, findSoundStickerAudio } = loadWith('../utils/soundSticker', {
    fs: { readFileSync: () => '{}', promises: { writeFile: async () => {} } },
  });
  const img = await Image.getEmptyImage(true);
  img.convertToAnim();
  const frame = await Image.generateFrame({ img: await Image.getEmptyImage() });
  const sticker = await img.save(null, { width: 12, height: 8, frames: [frame, frame] });
  // Ogg Opus de 1 s en silencio, como el que sale de extractAudio
  const audio = Buffer.from('T2dnUwACAAAAAAAAAAAAAAAAAAAAAAIotXIBE09wdXNIZWFkAQE4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAAAAAAABAAAASZW+VAEuT3B1c1RhZ3MGAAAAZmZtcGVnAQAAABQAAABlbmNvZGVyPUxhdmMgbGlib3B1c09nZ1MAAIC7AAAAAAAAAAAAAAIAAAAKgBc+MgcGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGCAvmOyOrYAgIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxk9nZ1MABLi8AAAAAAAAAAAAAAMAAADEnFduAQYICKyzDsY=', 'base64');
  const upload = async (_, { mediaType }) => ({ mediaUrl: 'https://example.invalid/' + mediaType, directPath: '/' + mediaType });
  const sock = {
    async sendMessage(jid, content) {
      const built = await generateWAMessageContent(content, { upload, jid });
      const message = proto.Message.decode(proto.Message.encode(built).finish());
      return { key: { remoteJid: jid, id: 'ENVIADO' }, message };
    },
  };
  const sent = await sendSoundSticker(sock, '200@s.whatsapp.net', { sticker, audio });
  assert.ok(sent.message.audioStickerMessage);
  assert.ok(!sent.message.stickerMessage);
  const visual = normalizeMessageContent(sent.message).stickerMessage;
  assert.equal(visual.directPath, '/sticker');
  assert.equal(visual.width, 12);
  assert.equal(visual.height, 8);
  assert.equal(visual.isAnimated, true);
  assert.equal(visual.audioMessage.directPath, '/audio');
  assert.equal(visual.audioMessage.seconds, 1);
  assert.equal(findSoundStickerAudio('ENVIADO').directPath, '/audio');
});

function loadSendLimiter() {
  delete global.__sendLimiter;
  delete global.__sendPause;
  const warnings = [];
  const mod = loadWith('../utils/sendLimiter', {
    './logger': { info() {}, warn: msg => warnings.push(msg) },
    './ffmpegQueue': { hasPriority: () => false },
  });
  return { ...mod, warnings };
}

test('el canal del chatbot no espera las colas de stickers ni de mensajes generales', async () => {
  const previousLanes = global.__sendLimiter;
  const previousPause = global.__sendPause;
  const makeLane = (gap, running = true) => ({ queue: [{}], running, lastAt: Date.now(), sent: [], gap, perMin: 0 });
  global.__sendLimiter = {
    sticker: makeLane([1000, 3000]),
    general: makeLane([250, 750]),
    assistant: { queue: [], running: false, lastAt: 0, sent: [], gap: [0, 0], perMin: 0 },
  };
  global.__sendPause = { until: 0, strikes: 0 };
  try {
    const limiter = loadWith('../utils/sendLimiter', {
      './logger': { info() {}, warn() {} },
      './ffmpegQueue': { hasPriority: () => false },
    });
    const sent = [];
    const sock = {
      async sendMessage(jid, content) { sent.push({ jid, content }); return { key: { id: 'assistant-fast' } }; },
      async relayMessage() {},
    };
    limiter.installSendLimiter(sock);
    await limiter.sendAssistantMessage(sock, 'chat', { text: 'Respuesta rápida' });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].content.text, 'Respuesta rápida');
    assert.equal(global.__sendLimiter.sticker.queue.length, 1);
    assert.equal(global.__sendLimiter.general.queue.length, 1);
  } finally {
    if (previousLanes === undefined) delete global.__sendLimiter;
    else global.__sendLimiter = previousLanes;
    if (previousPause === undefined) delete global.__sendPause;
    else global.__sendPause = previousPause;
  }
});

const overlimit = () => Object.assign(new Error('rate-overlimit'), { data: 429 });

async function advance(t, ms) {
  for (let i = 0; i < 50; i++) await Promise.resolve();
  t.mock.timers.tick(ms);
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

test('rate-overlimit pausa los envíos y reenvía el mismo sticker', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { installSendLimiter, warnings } = loadSendLimiter();
  const calls = [];
  let failNext = true;
  const sock = {
    async sendMessage(jid, content) {
      calls.push({ at: Date.now(), content });
      if (failNext) { failNext = false; throw overlimit(); }
      return { key: { id: 'ok' } };
    },
    async relayMessage() {},
  };
  installSendLimiter(sock);

  const sticker = Buffer.from('webp');
  let result;
  sock.sendMessage('g@g.us', { sticker }).then(r => { result = r; });
  let text;
  await advance(t, 3000);
  sock.sendMessage('g@g.us', { text: 'hola' }).then(r => { text = r; });

  await advance(t, 3000);
  assert.equal(calls.length, 1);
  assert.equal(warnings.length, 1);
  assert.equal(result, undefined);

  await advance(t, 3 * 60 * 1000);
  await advance(t, 3000);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].content.sticker, sticker);
  assert.ok(calls[1].at >= 1_000_000 + 3 * 60 * 1000);
  assert.deepEqual(result, { key: { id: 'ok' } });
  assert.deepEqual(text, { key: { id: 'ok' } });
});

test('la pausa sube a 6 min si WhatsApp insiste y se rinden tras 3 reintentos', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { installSendLimiter, warnings } = loadSendLimiter();
  let calls = 0;
  const sock = { async sendMessage() { calls++; throw overlimit(); }, async relayMessage() {} };
  installSendLimiter(sock);

  let error;
  sock.sendMessage('g@g.us', { text: 'x' }).catch(e => { error = e; });
  for (let i = 0; i < 40 && !error; i++) await advance(t, 60 * 1000);
  assert.equal(calls, 4);
  assert.match(error.message, /rate-overlimit/);
  assert.deepEqual(warnings.map(w => w.match(/(\d+) min/)[1]), ['3', '6', '6', '6']);
});

test('una reacción con rate-overlimit no se reintenta', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { installSendLimiter } = loadSendLimiter();
  let calls = 0;
  const sock = { async sendMessage() { calls++; throw overlimit(); }, async relayMessage() {} };
  installSendLimiter(sock);

  let done = false;
  sock.sendMessage('g@g.us', { react: { text: '✅' } }).then(() => { done = true; });
  await advance(t, 1000);
  assert.equal(done, true);
  assert.equal(calls, 1);
});

test('un sticker con sonido recibido se lee como sticker con su audio', async () => {
  const { proto } = await import('@whiskeysockets/baileys');
  const { unwrapMessage } = require('../utils/common');
  const raw = proto.Message.encode({
    audioStickerMessage: { message: { stickerMessage: { directPath: '/sticker', audioMessage: { directPath: '/audio', seconds: 2 } } } },
  }).finish();
  const sticker = unwrapMessage(proto.Message.decode(raw))?.stickerMessage;
  assert.equal(sticker?.directPath, '/sticker');
  assert.equal(sticker?.audioMessage?.directPath, '/audio');
});

test('los secretos de mensajes no se guardan en la sesión', async () => {
  const { useKeyWriteBehind } = require('../utils/keyWriteBehind');
  const writes = [];
  const keys = useKeyWriteBehind({ get: async () => ({ x: 1 }), set: async (d) => writes.push(d) });
  await keys.set({ 'message-secret': { a: { secret: 1 } }, 'pre-key': { 1: { k: 1 } } });
  assert.deepEqual(writes, [{ 'pre-key': { 1: { k: 1 } } }]);
  assert.deepEqual(await keys.get('message-secret', ['a']), {});
});

test('#s solo recibe enlaces y #s+a no descarga URLs', async () => {
  const plugin = loadWith('../plugins/stickers', {
    '../utils/linkMedia': { findLink: require('../utils/linkMedia').findLink, missingToolMsg: assert.fail },
    '../utils/downloadFile': { downloadToFile: assert.fail },
  });
  const sock = { sendMessage: async () => {} };
  for (const message of [
    { conversation: '#s+a https://vm.tiktok.com/Zabcd1234/' },
    { videoMessage: { caption: '#s' } },
    { extendedTextMessage: { text: '#s', contextInfo: { quotedMessage: {videoMessage:{}} } } },
  ]) {
    const replies = [];
    await plugin.handler({ key: { remoteJid:'chat' }, message }, sock, text=>replies.push(text));
    assert.match(replies[0], /#s <enlace>/);
    assert.match(replies[0], /#s\+a/);
  }
});

test('#s+a extrae el audio de videos enviados y citados en WhatsApp', async t => {
  const { spawnSync, execFileSync } = require('node:child_process');
  const { resolveFfmpegPath, resolveFfprobePath } = require('../utils/ffmpegBin');
  for (const bin of [resolveFfmpegPath(),resolveFfprobePath()]) {
    if (spawnSync(bin,['-version']).error?.code === 'ENOENT') return t.skip('Requiere FFmpeg y FFprobe');
  }
  const video = execFileSync(resolveFfmpegPath(), [
    '-v','error','-f','lavfi','-i','testsrc2=size=128x96:duration=1',
    '-f','lavfi','-i','sine=frequency=440:duration=1','-c:v','mpeg4',
    '-c:a','aac','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1',
  ]);
  const plugin = loadWith('../plugins/stickers', {
    '../utils/downloadFile': { downloadToFile: (_, type, file) => {
      assert.equal(type, 'video');
      return fs.promises.writeFile(file, video);
    } },
  });
  for (const message of [
    { videoMessage: { caption: '#s+a' } },
    { extendedTextMessage: { text: '#s+a', contextInfo: { quotedMessage: {videoMessage:{}} } } },
  ]) {
    const sent = [], replies = [];
    await plugin.handler({ key: {remoteJid:'chat'}, message },
      { sendMessage: async (_,payload) => { sent.push(payload); return {key:{id:'sent'}}; } }, text=>replies.push(text));
    assert.deepEqual(replies, []);
    const payload = sent.find(m=>m.sticker);
    assert.ok(payload?.sticker.includes(Buffer.from('ANIM')));
    assert.ok(payload.sound?.includes(Buffer.from('OpusHead')));
  }
});

test('un envío verificado vuelve a comprobar el permiso en el reintento', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { installSendLimiter, sendVerifiedMessage } = loadSendLimiter();
  let authorized = true;
  let checks = 0;
  let attempts = 0;
  const sock = {
    async sendMessage() {
      attempts++;
      throw overlimit();
    },
    async relayMessage() {},
  };
  installSendLimiter(sock);
  const result = sendVerifiedMessage(sock, '123@g.us', { text: 'aviso' }, {}, async current => {
    assert.equal(current, sock);
    checks++;
    if (!authorized) throw new Error('Destino ya no autorizado');
  });
  const rejected = assert.rejects(result, /Destino ya no autorizado/);
  await advance(t, 3000);
  assert.equal(attempts, 1);
  authorized = false;
  await advance(t, 3 * 60 * 1000);
  await advance(t, 3000);
  await rejected;
  assert.equal(checks, 2);
  assert.equal(attempts, 1);
});
