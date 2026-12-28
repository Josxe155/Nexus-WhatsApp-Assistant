'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const indexSource = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
const idle = () => new Promise(resolve => setImmediate(resolve));
const noop = () => {};
const firstChat = '100@s.whatsapp.net';
const otherChat = '200@s.whatsapp.net';

function message(id, chat = firstChat, time = Date.now()) {
  return {
    key: { id, remoteJid: chat, fromMe: false },
    message: { conversation: '#s' },
    messageTimestamp: Math.floor(time / 1000),
  };
}

async function startBot(onCommand = noop, { debug = false, linked = true, pairingNumber, requestPairingCode, chatbotEnabled = false, allowed = true, nexusPrivate = true, immediateSends = false, expectedErrors = [], mutedEntries = [], stickerLimits = false, muted = false, manualPaused=muted, assistantHandler, menuHandler, adminGroupJid=null, statsRows={}, existingRows={}, firebaseUnavailable=false, spamObserver=null, callPolicyFixture=null } = {}) {
  const { makeEventBuffer, proto, Browsers } = await import('@whiskeysockets/baileys');
  const startTime = Date.now();
  let now = startTime;
  let reconnect;
  let socket;
  let socketOptions;
  const handled = [];
  const aiHandled = [];
  const limitChecks = [];
  const sent = [];
  const presence = [];
  const errors = [];
  const output = [];
  const infos = [];
  const timers = [];
  const pairingRequests = [];
  const statsEvents = [];
  const controlEvents=[];let currentMode=chatbotEnabled?'text':'off';
  let statsReads=0;
  const plugin = {
    command: '#s',
    aliases: ['#s+a','#sticker','#stiker'],
    handler(msg, sock) {
      handled.push(msg.key);
      return onCommand(msg, sock);
    },
  };
  const baileys = {
    proto,
    default(options) {
      socketOptions = options;
      socket = {
        user: {id:'999@s.whatsapp.net'}, ev: makeEventBuffer({ debug: noop, trace: noop, warn: noop }), ws: new EventEmitter(),
        sendMessage(jid, content) { sent.push({ socket: this, jid, content }); },
        relayMessage(jid, content) { sent.push({ socket: this, jid, content }); },
        sendPresenceUpdate(state, jid) { presence.push({ state, jid }); },
        groupMetadata: () => new Promise(() => {}),
        requestPairingCode(number) {
          pairingRequests.push(number);
          return requestPairingCode ? requestPairingCode(pairingRequests.length) : Promise.resolve('ABCDEFGH');
        },
      };
      return socket;
    },
    Browsers,
    DisconnectReason: { connectionLost: 408, loggedOut: 401, restartRequired: 515 },
    makeCacheableSignalKeyStore: noop,
    useMultiFileAuthState: async () => ({ state: { creds: { registered: linked } }, saveCreds: noop }),
    fetchLatestBaileysVersion: async () => ({ version: [2, 0, 0] }),
  };
  const modules = {
    fs: { unlinkSync: noop, rmSync: noop },
    path,
    pino: () => ({}),
    'qrcode-terminal': {},
    './config': { PAIRING_NUMBER: '' },
    './config/settings': { isChatAllowed: () => allowed, getSetting: key => key === 'rateLimit' ? stickerLimits : key === 'private' ? nexusPrivate : allowed },
    './config/owner': { OWNERS: [], isOwnerMessage: () => false },
    './utils/baileys': { loadBaileys: async () => baileys },
    './utils/common': require('../utils/common'),
    './utils/ffmpegQueue': { runWithPriority: fn => fn() },
    './utils/groupCache': require('../utils/groupCache'),
    './utils/linkMedia': { findLink: () => false },
    './utils/logger': { info: msg => infos.push(msg), warn: noop, error: msg => errors.push(msg) },
    './utils/banner': { printBanner: async () => {} },
    './utils/pendingProgress': { installPendingProgress: noop, watchConfirmations: noop },
    './utils/offlineBatch': { installOfflineBatch: noop, countConfirmations: noop },
    './utils/mediaUpload': { logUploadErrors: noop, uploadAgent: undefined },
    './utils/loadProfile': { createLoadProfile: () => ({ wrapLogger: noop, install: noop }) },
    './utils/keyWriteBehind': { useKeyWriteBehind: keys => keys, discardPendingKeys: noop, removeSkippedKeyFiles: noop, installExitFlush: noop },
    './utils/quietSignal': { installQuietSignal: noop },
    './utils/rateLimit': {
      ...require('../utils/rateLimit'),
      checkRateLimit: (id, options) => {
        limitChecks.push({id,...options});
        return stickerLimits ? require('../utils/rateLimit').checkRateLimit(id, options) : {limited:false};
      },
    },
    './utils/sendLimiter': immediateSends ? { installSendLimiter: noop } : require('../utils/sendLimiter'),
    './utils/profileStatus': { updateAssistantProfileStatus: async () => true },
    './utils/soundSticker': { rememberSoundSticker: noop },
    './utils/tempCleaner': { startTempCleaner: noop },
    './services/owner-messenger': { observeOwner: async () => {} },
    './services/owner-conversations': require('../services/owner-conversations'),
    './services/spam-protection': spamObserver ? {createSpamProtection:()=>({observe:spamObserver})} : require('../services/spam-protection'),
    './services/invocation': require('../services/invocation'),
    './services/tolerance': require('../services/tolerance'),
    './services/call-policy': callPolicyFixture?{...require('../services/call-policy'),createCallPolicy:()=>callPolicyFixture,isExemptContact:callPolicyFixture.isExemptContact||(()=>false)}:require('../services/call-policy'),
    './services/owner-labels': {parseLabel:()=>null},
    './services/muted-contacts': require('../services/muted-contacts'),
    './services/contact-names': {createContactNames:()=>({observe:noop,lookup:()=>null})},
    './services/admin-group': {createAdminGroup:()=>({attach:noop,isSelf:()=>false,authorized:async(_sock,jid)=>jid===adminGroupJid,destination:async()=>adminGroupJid,configured:async()=>adminGroupJid,register:async()=>false,send:async(_sock,content,jid)=>{sent.push({jid,content});return {key:{id:'admin-response'}}}})},
    './services/chat-actions': {parseAction:()=>null},
    './services/contact-approval': {parseContactIntent:()=>null,isContactConfirmation:()=>false},
    './services/web-search': {parseWebSearch:()=>null},
    './services/reminders': {isReminderRequest:()=>false,createReminderService:()=>({start(){},handle:async()=>null})},
    './services/health': {updateConnection:()=>{},startHeartbeat:({getDb})=>{if(firebaseUnavailable) void getDb().catch(noop);}},
    './services/own-message-audit': {cleanOutput:t=>t,formatWhatsAppText:t=>t,notifyOwner:async()=>{},createOwnAudit:()=>async()=>{}},

    './services/nwa-chatbot': { hasMedia: m => !!m.message?.stickerMessage },
    './services/provider-status': { checkProviders: async () => {} },
    './services/firebase': {
      initializeFirebase: async () => {if(firebaseUnavailable) throw Error('Firebase no disponible');return {rtdb:{},firestore:{}};},
      isChatMuted: async () => muted,
      isManualInvocationPaused:async()=>manualPaused,
      isChatbotEnabled: async () => chatbotEnabled,
      getMutedChatEntries:async()=>mutedEntries,
      pauseSpamChats:async()=>false,
      getChatbotMode:async()=>currentMode,
      setChatbotMode:async value=>{controlEvents.push(value);if(value==='on')return currentMode==='off'?(currentMode='text'):currentMode;currentMode=value==='voice-off'?(currentMode==='off'?'off':'text'):value;return currentMode;},
      setChatMuted:async (jid,value)=>{controlEvents.push([jid,value]);return true;},
      recordOwnerConversation:async event=>statsEvents.push(event),
      getOwnerConversationStats:async()=>{statsReads++;return statsRows;},
      getExistingConversations:async()=>existingRows,
      getOwnerLabel:async()=>null,
    },
    './plugins/owner': require('../plugins/owner'),
    './plugins/voice': { command: '#voz', aliases: ['#tts'], handler: plugin.handler },
    './plugins/menu': { command: '#menu', aliases: ['#comandos'], handler: menuHandler||plugin.handler },
    './plugins/assistant': {
      command: '#chat',
      aliases: ['#vision', '#on', '#off', '#mute', '#unmute', '#estado','#help','#ayuda'],
      handler: assistantHandler || (msg => aiHandled.push(msg.key.id)),
    },
  };
  const sandbox = {
    __dirname: root,
    require(id) {
      if (id.startsWith('./runtime/')) {
        const filename = path.join(root, id + '.js');
        const mod = { exports: {} };
        vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
          ...sandbox, __dirname: path.dirname(filename), module: mod,
          require: dep => sandbox.require(dep.replace(/^\.\.\//, './')),
        }, { filename });
        return mod.exports;
      }
      if (id.startsWith('./plugins/')) return id === './plugins/stickers' ? plugin : (modules[id] || {});
      if (!Object.hasOwn(modules, id)) throw new Error(`Dependencia sin simular: ${id}`);
      return modules[id];
    },
    Date: class extends Date { static now() { return now; } },
    process: { env: { PAIRING_NUMBER: pairingNumber, BOT_DEBUG_RECEIVE: debug ? '1' : '0' }, on: noop, platform: 'linux' },
    console: { log: msg => output.push(msg) },
    setTimeout(fn, ms) { timers.push({ fn, ms }); if (ms === 2000 || ms === 3000) queueMicrotask(fn); else reconnect = fn; return 1; },
    clearTimeout: noop,
  };
  vm.runInNewContext(indexSource, sandbox, { filename: 'index.js' });
  await idle();
  function checkConnection() {
    assert.deepEqual(errors, []);
    socket.ev.emit('connection.update', { connection: 'open' });
  }
  function disconnect(statusCode) {
    socket.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { statusCode } } });
    socket.ev.destroy();
    if (statusCode === 401) assert.match(errors.shift(), /cerró la sesión/);
  }
  async function reopenAfter(ms) {
    const previous = socket;
    now += ms;
    reconnect();
    await idle();
    checkConnection();
    assert.notEqual(previous, socket);
  }
  if (linked) checkConnection();
  return {
    handled,
    aiHandled,
    limitChecks,
    output,
    infos,
    timers,
    pairingRequests,
    statsEvents,
    controlEvents,
    get statsReads(){return statsReads;},
    sent,
    presence,
    disconnect,
    reopenAfter,
    startTime,
    get socket() { return socket; },
    get socketOptions() { return socketOptions; },
    async deliver(type, ...messages) {
      socket.ev.emit('messages.upsert', { messages, type });
      await idle();
      await idle();
      assert.deepEqual(errors, expectedErrors.slice(0, errors.length));
    },
    async reconnectAfter(ms, statusCode = 408) {
      disconnect(statusCode);
      await reopenAfter(ms);
    },
  };
}

test('un 428 conserva el comando almacenado en el búfer hasta la reconexión', async () => {
  const sockets = [];
  const bot = await startBot((msg, sock) => sockets.push(sock));
  const command = message('buffered');
  bot.socket.ev.buffer();
  await bot.deliver('notify', command);
  bot.disconnect(428);
  await idle();
  assert.deepEqual(bot.handled, []);
  await bot.reopenAfter(5_000);
  await idle();
  assert.deepEqual(bot.handled, [command.key]);
  assert.equal(sockets[0], bot.socket);
  await bot.deliver('append', command);
  assert.deepEqual(bot.handled, [command.key]);
});

for (const statusCode of [428, 401]) {
  test(`un envío pendiente después de un cierre ${statusCode} respeta la sesión`, async () => {
    const bot = await startBot();
    const previous = bot.socket;
    const content = { sticker: Buffer.from('resultado') };
    bot.disconnect(statusCode);
    const sending = previous.sendMessage(firstChat, content);
    await idle();
    assert.deepEqual(bot.sent, []);
    await bot.reopenAfter(5_000);
    await sending;
    const expected = statusCode === 428 ? [{ socket: bot.socket, jid: firstChat, content }] : [];
    assert.deepEqual(bot.sent, expected);
  });
}

for (const type of ['notify', 'append']) {
  test(`el comando recuperado con ${type} después de un aviso cifrado se ejecuta una sola vez`, async () => {
    const bot = await startBot();
    const command = message('retry');
    await bot.deliver('notify', { ...command, message: null, messageStubType: 2 });
    assert.equal(bot.handled.length, 0);
    await bot.deliver(type, command);
    await bot.deliver('notify', command);
    assert.deepEqual(bot.handled, [command.key]);
  });
}

test('dos chats pueden enviar comandos con el mismo identificador', async () => {
  const bot = await startBot();
  const first = message('shared');
  const second = message('shared', otherChat);
  await bot.deliver('notify', first, second);
  assert.deepEqual(bot.handled, [first.key, second.key]);
});

test('recupera una sola vez el video que el búfer entrega únicamente en el historial reciente', async () => {
  const bot = await startBot();
  const { proto } = await import('@whiskeysockets/baileys');
  const { RECENT, ON_DEMAND, FULL } = proto.HistorySync.HistorySyncType;
  const video = message('video');
  video.message = { videoMessage: { caption: '#s+a' } };
  const history = (syncType, messages) => bot.socket.ev.emit('messaging-history.set', {
    syncType, messages, chats: [], contacts: [],
  });
  history(ON_DEMAND, [message('pedido')]);
  history(FULL, [message('completo')]);
  bot.socket.ev.buffer();
  history(RECENT, [message('anterior', firstChat, bot.startTime - 5000), video]);
  await bot.deliver('notify', video);
  assert.deepEqual(bot.handled, []);
  bot.socket.ev.flush();
  await idle();
  assert.deepEqual(bot.handled, [video.key]);
  await bot.deliver('append', video);
  assert.deepEqual(bot.handled, [video.key]);
});

function videoMessage(id, caption, parent, associationType = 5) {
  const msg = message(id);
  msg.message = { videoMessage: { caption } };
  if (parent) {
    msg.message.messageContextInfo = { messageAssociation: { parentMessageKey: { id: parent }, associationType } };
    msg.message = { associatedChildMessage: { message: msg.message } };
  }
  return msg;
}

for (const childFirst of [true, false]) {
  test(`el video SD y su copia HD producen un sticker aunque llegue primero ${childFirst ? 'HD' : 'SD'}`, async () => {
    const bot = await startBot();
    const parent = videoMessage('sd', '#s+a');
    const child = videoMessage('hd', '#s+a', 'sd');
    const [first, second] = childFirst ? [child, parent] : [parent, child];
    await bot.deliver('notify', first);
    await bot.deliver('append', second, first);
    assert.deepEqual(bot.handled, [first.key]);
  });
}

for (const associationType of [22, 99]) {
  test(`la copia HD con asociación tipo ${associationType} no produce un segundo sticker`, async () => {
    const bot = await startBot();
    const parent = videoMessage('sd', '#s+a');
    const child = videoMessage('hd', '#s+a', 'sd', associationType);
    const assoc = child.message.associatedChildMessage.message.messageContextInfo.messageAssociation;
    assoc.parentMessageKey = { remoteJid: parent.key.remoteJid, fromMe: true, id: 'sd' };
    child.message = { messageContextInfo: child.message.associatedChildMessage.message.messageContextInfo, ...child.message };
    await bot.deliver('notify', parent);
    await bot.deliver('notify', child);
    assert.deepEqual(bot.handled, [parent.key]);
  });
}

test('acepta una descripción exclusiva de HD y los videos independientes que comparten un álbum', async () => {
  const bot = await startBot();
  const child = videoMessage('hd', '#s+a', 'sd');
  const orphan = videoMessage('sin-enlace', '#s+a');
  orphan.message.videoMessage.contextInfo = { pairedMediaType: 2 };
  orphan.message = { limitSharingMessage: { message: orphan.message } };
  const album = ['a', 'b'].map(id => videoMessage(id, '#s+a', 'album', 1));
  const other = videoMessage('otra-asociacion', '#s+a', 'sd', 14);
  await bot.deliver('notify', videoMessage('sd', ''), child, orphan, ...album, other);
  assert.deepEqual(bot.handled, [child, orphan, ...album, other].map(m => m.key));
});

test('tras una desconexión larga se reciben los comandos pendientes del proceso actual', async () => {
  const bot = await startBot();
  await bot.reconnectAfter(20 * 60_000);
  const duringOutage = message('offline', firstChat, bot.startTime + 60_000);
  const beforeStartup = message('stale', firstChat, bot.startTime - 180_000);
  await bot.deliver('append', beforeStartup, duringOutage);
  assert.deepEqual(bot.handled, [duringOutage.key]);
});

test('un grupo sin metadatos disponibles puede ejecutar un comando', async () => {
  const bot = await startBot();
  const command = message('group', '123@g.us');
  command.key.participant = firstChat;
  await bot.deliver('notify', command);
  assert.deepEqual(bot.handled, [command.key]);
});

test('un comando lento no frena a los demás comandos de la misma tanda', async () => {
  let resume;
  const pause = new Promise(resolve => { resume = resolve; });
  const bot = await startBot((msg) => {
    if (msg.key.id === 'first') return pause;
  });
  const first = message('first');
  const second = message('second');
  bot.deliver('notify', first, second);
  await idle();
  assert.deepEqual(bot.handled, [first.key, second.key]);
  resume();
  await idle();
});

test('tras una desvinculación la cuenta nueva recibe comandos', async () => {
  const bot = await startBot();
  await bot.reconnectAfter(5_000, 401);
  await bot.deliver('notify', message('afterLogout'));
  assert.deepEqual(bot.handled.map((k) => k.id), ['afterLogout']);
});

const qrReady = async (bot) => {
  bot.socket.ev.emit('connection.update', { qr: 'qr' });
  await idle();
};

test('pide el código de vinculación cuando WhatsApp está listo y una sola vez por conexión', async () => {
  const bot = await startBot(noop, { linked: false, pairingNumber: '50212345678' });
  assert.deepEqual(bot.pairingRequests, []);
  await qrReady(bot);
  await qrReady(bot);
  assert.deepEqual(bot.pairingRequests, ['50212345678']);
  assert.ok(bot.output.includes('\nCódigo de vinculación: ABCD-EFGH'));
  assert.ok(bot.infos.every(line => !line.includes('ABCD-EFGH')));
});

test('si falla pedir el código lo vuelve a intentar sin esperar a otra conexión', async () => {
  const bot = await startBot(noop, {
    linked: false,
    pairingNumber: '50212345678',
    requestPairingCode: n => (n === 1 ? Promise.reject(new Error('Connection Closed')) : Promise.resolve('WXYZ1234')),
  });
  await qrReady(bot);
  const retry = bot.timers.at(-1);
  assert.equal(retry.ms, 5000);
  retry.fn();
  await idle();
  assert.equal(bot.pairingRequests.length, 2);
  assert.ok(bot.output.includes('\nCódigo de vinculación: WXYZ-1234'));
});

test('cuando el código vence avisa y el siguiente sale sin esperar más cada vez', async () => {
  const bot = await startBot(noop, { linked: false, pairingNumber: '50212345678' });
  for (let i = 0; i < 4; i++) {
    const previous = bot.socket;
    await qrReady(bot);
    bot.socket.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { statusCode: 408 } } });
    await idle();
    assert.ok(bot.output.at(-1).includes('El código anterior ya no sirve'));
    assert.equal(bot.timers.at(-1).ms, 5000);
    bot.timers.at(-1).fn();
    await idle();
    assert.notEqual(previous, bot.socket);
  }
  assert.equal(bot.pairingRequests.length, 4);
});

test('sin código ni QR en pantalla, los fallos de conexión siguen esperando cada vez más', async () => {
  const bot = await startBot(noop, { linked: false, pairingNumber: '50212345678' });
  for (const ms of [5000, 10000, 20000]) {
    bot.socket.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { statusCode: 408 } } });
    await idle();
    assert.equal(bot.timers.at(-1).ms, ms);
    bot.timers.at(-1).fn();
    await idle();
  }
});


test('el chatbot automático nunca responde en grupos', async () => {
  const bot = await startBot(noop, { chatbotEnabled: true, allowed: false });
  const first = message('chatbot-first', 'otro-grupo@g.us');
  first.key.participant = firstChat;
  first.message = { conversation: 'Hola, Nexus' };
  const second = message('chatbot-second', 'otro-grupo@g.us');
  second.key.participant = firstChat;
  second.message = { conversation: '¿Cómo estás?' };
  await bot.deliver('notify', first, second);
  assert.deepEqual(bot.aiHandled, []);
  assert.equal(bot.limitChecks.length, 0);
});

test('los comandos manuales del chatbot tampoco responden en grupos', async () => {
  const bot = await startBot(noop, { chatbotEnabled: true, allowed: false });
  const manual = message('chatbot-manual', 'otro-grupo@g.us');
  manual.key.participant = firstChat;
  manual.message = { conversation: '#chat hola' };
  await bot.deliver('notify', manual);
  assert.deepEqual(bot.aiHandled, []);
  assert.equal(bot.limitChecks.length, 0);
});


test('dos mensajes rápidos se agrupan y reciben una respuesta con presencia', async () => {
  const batches = [];
  const bot = await startBot(noop, {
    chatbotEnabled: true,
    assistantHandler: async (_msg, _sock, reply, _group, body, _owner, entries) => {
      batches.push({body, count:entries.length});
      return reply('respuesta automática');
    },
  });
  const first = message('auto-first');
  first.message = { conversation: 'hola' };
  const second = message('auto-second');
  second.message = { conversation: 'siguiente mensaje' };
  await bot.deliver('notify', first, second);
  assert.deepEqual(batches, [{body:'hola\nsiguiente mensaje',count:2}]);
  assert.deepEqual(bot.presence.map(item => item.state), ['composing', 'paused']);
  assert.equal(bot.timers.filter(timer => timer.ms === 2000).length, 2);
  assert.equal(bot.timers.filter(timer => timer.ms === 3000).length, 1);
  assert.equal(bot.sent.filter(item => item.content?.text === '*Nexus* respuesta automática').length,1);
});

test('stickers siguen disponibles con IA apagada y chat silenciado, en privado y grupos autorizados', async () => {
  const bot = await startBot(noop,{chatbotEnabled:false, muted:true, allowed:true});
  const dm=message('sticker-dm');
  const group=message('sticker-group','grupo@g.us');
  group.key.participant=firstChat;
  await bot.deliver('notify',dm,group);
  assert.equal(bot.handled.length,2);
  assert.deepEqual(bot.aiHandled,[]);
});

test('propietario puede citar una respuesta Nexus o invocar @Nexus sin responder mensajes propios normales', async()=>{
 const bot=await startBot(noop,{chatbotEnabled:true});
 const normal=message('self-plain');normal.key.fromMe=true;normal.message={conversation:'hola'};
 const invoke=message('self-invoke');invoke.key.fromMe=true;invoke.message={conversation:'@Nexus explica esto'};
 const quote=message('self-quote');quote.key.fromMe=true;quote.message={extendedTextMessage:{text:'sigue',contextInfo:{stanzaId:'prev',participant:'999@s.whatsapp.net',quotedMessage:{conversation:'*Nexus* respuesta'}}}};
 await bot.deliver('notify',normal);
 assert.equal(bot.aiHandled.length,0);
 await bot.deliver('notify',invoke);
 assert.equal(bot.aiHandled.length,1);
 await bot.deliver('notify',quote);
 assert.equal(bot.aiHandled.length,2);
 const group=message('self-group','test@g.us');group.key.fromMe=true;group.message={conversation:'@Nexus hola'};
 await bot.deliver('notify',group);
 assert.equal(bot.aiHandled.length,2);
});

test('@Nexus funciona en privado incluso con respuestas automáticas apagadas, sin activar grupos',async()=>{
 const bot=await startBot(noop,{chatbotEnabled:false});
 const normal=message('off-normal');normal.message={conversation:'hola'};
 const manual=message('off-manual');manual.message={conversation:'@Nexus hola'};
 const owner=message('off-owner');owner.key.fromMe=true;owner.message={conversation:'@Nexus hola'};
 const group=message('off-group','test@g.us');group.message={conversation:'@Nexus hola'};
 await bot.deliver('notify',normal,manual,owner,group);
 assert.equal(bot.aiHandled.length,2);
});

test('ventana móvil absorbe mensajes cada 1.9 segundos y cancela temporizadores anteriores',async()=>{
 let now=0, timers=[];const session={assistantBatches:new Map()};
 const code=fs.readFileSync(path.join(root,'runtime/messages.js'),'utf8');
 const source=code.slice(code.indexOf('function collectAssistantBatch'),code.indexOf('const COOLDOWN_RETRIES'));
 const collect=vm.runInNewContext(source+'; collectAssistantBatch',{Date:{now:()=>now},setTimeout:(fn,ms)=>{const t={fn,at:now+ms};timers.push(t);return t;},clearTimeout:t=>{t.cancelled=true;}});
 let resolved=false;const promise=collect(session,'chat',{},'uno');promise.then(()=>resolved=true);
 now=1900;collect(session,'chat',{},'dos');
 now=3800;collect(session,'chat',{},'tres');
 for(const t of timers.filter(t=>t.at<=3800))t.fn();await idle();assert.equal(resolved,false);
 now=5800;for(const t of timers.filter(t=>t.at<=5800&&!t.cancelled))t.fn();
 const entries=await promise;assert.equal(entries.map(x=>x.body).join(','),'uno,dos,tres');
 assert.equal(session.assistantBatches.size,0);
});

test('un eco propio con prefijo de Nexus no produce una nueva respuesta',async()=>{
 const bot=await startBot(noop,{chatbotEnabled:true});
 const echo=message('echo');echo.key.fromMe=true;echo.message={extendedTextMessage:{text:'*Nexus* respuesta',contextInfo:{stanzaId:'prev',participant:'999@s.whatsapp.net',quotedMessage:{conversation:'*Nexus* anterior'}}}};
 await bot.deliver('notify',echo);assert.equal(bot.aiHandled.length,0);
});

test('dos stickers sin texto llegan juntos al chatbot, con IDs distintos y una sola salida', async()=>{
 const batches=[];
 const bot=await startBot(noop,{chatbotEnabled:true,assistantHandler:async(_m,_s,reply,_g,_b,_o,entries)=>{
   batches.push(entries.map(x=>x.key.id).join(','));
   return reply('respuesta conjunta');
 }});
 const one=message('visual-one'),two=message('visual-two');
 one.message={stickerMessage:{mimetype:'image/webp'}};
 two.message={stickerMessage:{mimetype:'image/webp'}};
 await bot.deliver('notify',one,two);
 assert.deepEqual(batches,['visual-one,visual-two']);
 assert.equal(bot.sent.filter(x=>x.content?.text==='*Nexus* respuesta conjunta').length,1);
 assert.equal(bot.handled.length,0);
});

test('WhatsApp recibe el menú de stickers sin prefijo y con firma al final',async()=>{
 const bot=await startBot(noop,{menuHandler:require('../plugins/menu').handler});
 const msg=message('menu-publico');msg.message={conversation:'#menu'};
 await bot.deliver('notify',msg);
 const out=bot.sent.find(x=>typeof x.content?.text==='string')?.content.text;
 assert.match(out,/^╭─「 \*MENÚ DE COMANDOS\* 」/);
 assert.match(out,/\*Nexus\*$/);
 assert.equal((out.match(/\*Nexus\*/g)||[]).length,1);
 assert.doesNotMatch(out,/#on|#voz|@Nexus|#chat/);
});

test('help y ayuda se enrutan al chatbot, no al menú de stickers',async()=>{
 const called=[];
 const bot=await startBot(noop,{assistantHandler:async(_m,_s,reply,_g,body)=>{called.push(body);return reply('Ayuda chatbot');},menuHandler:()=>{throw Error('menú incorrecto');}});
 for(const command of ['#help','#ayuda']){
  const msg=message('help-'+command);msg.message={conversation:command};
  await bot.deliver('notify',msg);
 }
 assert.deepEqual(called,['#help','#ayuda']);
 assert.equal(bot.sent.filter(x=>x.content?.text==='*Nexus* Ayuda chatbot').length,2);
});

test('el nombre de registro es Nexus y conserva el cliente web base', async () => {
  const { Browsers } = await import('@whiskeysockets/baileys');
  const bot = await startBot();
  assert.deepEqual(Array.from(bot.socketOptions.browser), ['Nexus', ...Browsers.ubuntu('Chrome').slice(1)]);
  assert.ok(bot.infos.some(line => line.includes('Dispositivo configurado: Nexus')));
  assert.ok(bot.infos.some(line => line.includes('Bot Conectado')));
});

test('la estadística se consulta exclusivamente desde el registro autorizado y por el propietario', async()=>{
 const group='777@g.us',bot=await startBot(noop,{adminGroupJid:group});
 const question=(id,jid,fromMe)=>({key:{id,remoteJid:jid,fromMe},message:{conversation:'#conversaciones'},messageTimestamp:Math.floor(Date.now()/1000)});
 await bot.deliver('notify',question('private',firstChat,false));
 await bot.deliver('notify',question('foreign','888@g.us',true));
 await bot.deliver('notify',question('not-owner',group,false));
 assert.equal(bot.statsReads,0);
 await bot.deliver('notify',question('owner',group,true));
 assert.equal(bot.statsReads,1);
 assert.equal(bot.sent.at(-1).jid,group);
 assert.match(bot.sent.at(-1).content.text,/Todavía no tengo/);
});
test('llegan al contador solo los mensajes manuales del dueño, no comandos ni historial',async()=>{
 const bot=await startBot(noop);
 const m=(id,body,fromMe=true)=>({key:{id,remoteJid:firstChat,fromMe},message:{conversation:body},messageTimestamp:Math.floor(Date.now()/1000)});
 await bot.deliver('notify',m('owner','hola'));
 await bot.deliver('notify',m('command','#conversaciones'));
 await bot.deliver('append',m('history','hola'));
 await bot.deliver('notify',m('other','hola',false));
 assert.equal(bot.statsEvents.length,1);
 assert.deepEqual(bot.statsEvents[0].ids,[firstChat]);
 assert.doesNotMatch(JSON.stringify(bot.statsEvents[0]),/hola/);
});

test('solo órdenes desde la cuenta real o registro exclusivo cambian el modo de llamadas',async()=>{
 const group='777@g.us',commands=[],bot=await startBot(noop,{adminGroupJid:group,callPolicyFixture:{command:async mode=>{commands.push(mode);return 'modo '+mode},onCalls:async()=>{}}});
 const msg=(id,jid,fromMe,body)=>({key:{id,remoteJid:jid,fromMe},message:{conversation:body},messageTimestamp:Math.floor(Date.now()/1000)});
 await bot.deliver('notify',msg('fake-owner',group,false,'#juego on'));
 await bot.deliver('notify',msg('foreign-group','888@g.us',true,'#juego on'));
 await bot.deliver('append',msg('old',firstChat,true,'@Nexus voy a jugar'));
 assert.deepEqual(commands,[]);
 await bot.deliver('notify',msg('own',firstChat,true,'@Nexus voy a jugar'));
 assert.deepEqual(commands,['reject']);
 assert.equal(bot.sent.at(-1).jid,group);
 await bot.deliver('notify',msg('stop',group,true,'#juego off'));
 assert.deepEqual(commands,['reject','allow']);
});

test('@Nexus funciona con el modo apagado y respeta un chat silenciado', async()=>{
 const received=[];
 const bot=await startBot(noop,{muted:false,chatbotEnabled:false,assistantHandler:(m,s,r,g,body,owner,batch,typing,opts)=>received.push({body,batch,opts})});
 const m=(id,body,fromMe=false)=>({key:{id,remoteJid:firstChat,fromMe},message:{conversation:body},messageTimestamp:Math.floor(Date.now()/1000)});
 await bot.deliver('notify',m('normal','mensaje sin invocacion'),m('explicit','@nExUs hola'));
 assert.equal(received.length,1);assert.equal(received[0].body,'@nExUs hola');assert.equal(received[0].batch.length,1);assert.equal(received[0].opts.mentionInvocation,true);
 await bot.deliver('notify',m('owner','@Nexus! hola',true));assert.equal(received.length,2);
 const protectedBot=await startBot(noop,{muted:true,manualPaused:true,chatbotEnabled:false});
 await protectedBot.deliver('notify',m('private-pause','@nexus hola'));assert.equal(protectedBot.aiHandled.length,0);
});

test('avisos de tolerancia solo al grupo administrativo y sin mensajes originales',async()=>{
 const group='777@g.us';
 const bot=await startBot(noop,{adminGroupJid:group,chatbotEnabled:true,assistantHandler:async(m,s,r,g,body,owner,batch,typing,opts)=>{
  await opts.onTolerance({chatId:firstChat,name:'Contacto de prueba',score:15,milestones:[15],reason:'insulto directo'});
 }});
 const m=message('tolerance-test');m.message={conversation:'insulto de prueba'};
 await bot.deliver('notify',m);
 assert.equal(bot.sent.length,1);assert.equal(bot.sent[0].jid,group);
 assert.match(bot.sent[0].content.text,/CONTADOR DE TOLERANCIA/);assert.match(bot.sent[0].content.text,/15%/);
 assert.doesNotMatch(bot.sent[0].content.text,/insulto de prueba/);
});

test('las variantes de silenciar y #llamadas del owner llegan al controlador, no a la IA',async()=>{
 const group='777@g.us',commands=[],bot=await startBot(noop,{adminGroupJid:group,chatbotEnabled:true,callPolicyFixture:{command:async mode=>{commands.push(mode);return 'modo '+mode},onCalls:async()=>{}}});
 const m=(id,body,fromMe=true)=>({key:{id,remoteJid:'999@s.whatsapp.net',fromMe},message:{conversation:body},messageTimestamp:Math.floor(Date.now()/1000)});
 await bot.deliver('notify',m('silence','@nexus silenciar llamadas'));
 await bot.deliver('notify',m('silence2','@nexus quiero que silencies las llamadas que entren'));
 await bot.deliver('notify',m('status','#llamadas'));
 assert.deepEqual(commands,['reject','reject','status']);
 assert.equal(bot.aiHandled.length,0);assert.ok(bot.sent.every(x=>x.jid===group));
 await bot.deliver('notify',m('foreign','#llamadas rechazar',false));
 assert.deepEqual(commands,['reject','reject','status']);
});

test('el registro muestra chats existentes cuando no hay conteos manuales, no un vacío repetido',async()=>{
 const group='777@g.us',bot=await startBot(noop,{adminGroupJid:group,existingRows:{a:{ids:[firstChat],lastAt:Date.now()}}});
 const m={key:{id:'owner-existing',remoteJid:group,fromMe:true},message:{conversation:'#conversaciones'},messageTimestamp:Math.floor(Date.now()/1000)};
 await bot.deliver('notify',m);
 assert.match(bot.sent.at(-1).content.text,/chats existentes detectados/);
 assert.match(bot.sent.at(-1).content.text,/100@s.whatsapp.net/);
});
test('un append nuevo de la cuenta vinculada cuenta actividad y controla llamadas sin ejecutar comandos antiguos',async()=>{
 const group='777@g.us',controls=[],bot=await startBot(noop,{adminGroupJid:group,callPolicyFixture:{command:async mode=>{controls.push(mode);return 'modo '+mode},onCalls:async()=>{}}});
 const ts=Math.floor(bot.startTime/1000);
 const m=(id,text,when)=>({key:{id,remoteJid:firstChat,fromMe:true},message:{conversation:text},messageTimestamp:when});
 await bot.deliver('append',m('oldcall','@nexus silenciar llamadas',ts-10));
 await bot.deliver('append',m('newmanual','mensaje nuevo',ts+1));
 await bot.deliver('append',m('newcall','@nexus silenciar llamadas',ts+1));
 assert.equal(bot.statsEvents.length,1);
 assert.deepEqual(controls,['reject']);
});
test('el aviso de llamada confirmada llega exclusivamente al registro del propietario',async()=>{
 const group='777@g.us',event={from:'123456789@s.whatsapp.net',phone:'123456789@s.whatsapp.net',calledAt:Date.now()-2000,rejectedAt:Date.now(),isVideo:false};
 const fixture={command:async()=>'',onCalls:async(_sock,_calls,{onRejected})=>onRejected(event)};
 const bot=await startBot(noop,{adminGroupJid:group,callPolicyFixture:fixture});
 bot.socket.ev.emit('call',[{status:'offer'}]);await idle();await idle();
 assert.equal(bot.sent.length,1);assert.equal(bot.sent[0].jid,group);
 assert.match(bot.sent[0].content.text,/LLAMADA RECHAZADA/);assert.match(bot.sent[0].content.text,/Hora de llamada/);
 const noGroup=await startBot(noop,{callPolicyFixture:fixture});
 noGroup.socket.ev.emit('call',[{status:'offer'}]);await idle();await idle();
 assert.equal(noGroup.sent.length,0);
});

test('desactivar rechazo natural del dueño no llega al modelo y las órdenes de mensajes son independientes',async()=>{
 const group='777@g.us',calls=[],bot=await startBot(noop,{adminGroupJid:group,chatbotEnabled:true,callPolicyFixture:{command:async mode=>{calls.push(mode);return 'modo '+mode},onCalls:async()=>{}}});
 const m=(id,jid,body,fromMe=true)=>({key:{id,remoteJid:jid,fromMe},message:{conversation:body},messageTimestamp:Math.floor(Date.now()/1000)});
 await bot.deliver('notify',m('callallow','999@s.whatsapp.net','@nexus desactiva el rechazo de llamadas'));
 await bot.deliver('notify',m('off','999@s.whatsapp.net','@nexus silencia los mensajes'));
 await bot.deliver('notify',m('text','999@s.whatsapp.net','@nexus reactiva los mensajes'));
 await bot.deliver('notify',m('voice',group,'@nexus responde por voz'));
 await bot.deliver('notify',m('mute',firstChat,'@nexus silencia este chat'));
 await bot.deliver('notify',m('unmute',firstChat,'@nexus reactiva este chat'));
 await bot.deliver('notify',m('status','999@s.whatsapp.net','@nexus estado de los mensajes'));
 assert.deepEqual(calls,['allow']);
 assert.deepEqual(bot.controlEvents,['off','text','voice',[firstChat,true],[firstChat,false]]);
 assert.ok(bot.sent.every(x=>x.jid===group));assert.equal(bot.aiHandled.length,0);
 await bot.deliver('notify',m('other-group','888@g.us','@nexus silencia los mensajes'));
 await bot.deliver('notify',m('nonowner',firstChat,'@nexus desactiva las respuestas automáticas',false));
 assert.deepEqual(bot.controlEvents,['off','text','voice',[firstChat,true],[firstChat,false]]);
});

test('el control natural de silencio respeta al propietario incluso para una excepción de llamadas',async()=>{
 const group='777@g.us',jid='777@lid';
 const bot=await startBot(noop,{adminGroupJid:group,chatbotEnabled:true,callPolicyFixture:{command:async()=>assert.fail('no cambiar llamadas'),onCalls:async()=>{},isExemptContact:()=>true}});
 const msg=(id,body)=>({key:{id,remoteJid:jid,remoteJidAlt:'777777777@s.whatsapp.net',fromMe:true},message:{conversation:body},messageTimestamp:Math.floor(Date.now()/1000)});
 await bot.deliver('notify',msg('protected-mute','@Nexus silencia este chat'));
 await bot.deliver('notify',msg('protected-unmute','@Nexus reactiva este chat'));
 assert.deepEqual(bot.controlEvents,[[jid,true],[jid,false]]);
 assert.ok(bot.sent.every(x=>x.jid===group));assert.equal(bot.aiHandled.length,0);
});

test('la depuración registra volumen y duración sin texto, identificadores ni parámetros', async () => {
  const bot = await startBot(noop, {debug:true});
  const command = message('id-privado');
  command.message.conversation = '#s texto-confidencial';
  await bot.deliver('notify', command);
  const logs = bot.infos.join('\n');
  assert.match(logs, /Recepción notify: 1/);
  assert.match(logs, /\[Comando\] #s \| completado \| \d+ ms/);
  for (const value of [firstChat, 'id-privado', 'texto-confidencial']) assert.ok(!logs.includes(value));
});

test('la selección de grupos y los límites no habilitan Nexus ni bloquean su chat privado', async()=>{
  const group='777@g.us';
  for (const allowed of [false,true]) {
    const bot=await startBot(noop,{allowed,chatbotEnabled:true,stickerLimits:true});
    const send=async(id,jid,text,own=false)=>{
      const m=message(id,jid);
      m.key.fromMe=own;
      if(jid===group)m.key.participant=firstChat;
      m.message={conversation:text};
      await bot.deliver('notify',m);
    };
    await send('chat',firstChat,'hola');
    await send('voice',firstChat,'#voz');
    await send('mention',group,'@Nexus hola');
    await send('manual',group,'#chat hola');
    await send('own',group,'#voz on',true);
    assert.deepEqual(bot.aiHandled,['chat']);
    assert.equal(bot.limitChecks.length,0);
    await send('group',group,'#sticker');
    await send('own-sticker',group,'#sticker',true);
    assert.equal(bot.handled.filter(k=>k.remoteJid===group).length, allowed?2:0);
    assert.equal(bot.limitChecks.length,allowed?2:0);
  }
});

test('los controles de stickers solo se muestran al propietario en privado o en su registro verificado',async()=>{
  const group='777@g.us',bot=await startBot(noop,{allowed:false,adminGroupJid:group,immediateSends:true});
  const send=(id,remoteJid,fromMe)=>bot.deliver('notify',{
    key:{id,remoteJid,fromMe},message:{conversation:'#limites'},messageTimestamp:Math.floor(Date.now()/1000)
  });
  await send('peer',firstChat,false);
  await send('foreign','888@g.us',true);
  await send('member',group,false);
  assert.equal(bot.sent.length,0);
  await send('admin',group,true);
  await send('private',firstChat,true);
  assert.equal(bot.sent.length,2);
  assert.ok(bot.sent.every(x=>x.content.text.includes('Límites de stickers')));
  assert.deepEqual(bot.controlEvents,[]);
  assert.equal(bot.limitChecks.length,0);
});

test('cinco stickers entre privado y grupo agotan el mismo cupo aunque cambie el alias o el JID',async t=>{
  let at=Date.now();
  t.mock.method(Date,'now',()=>at);
  const bot=await startBot(()=>true,{stickerLimits:true,immediateSends:true});
  for (const [i,cmd] of ['#s','#sticker','#stiker','#s+a','#sticker','#s'].entries()) {
    const m=message('quota'+i,i%2?'700@g.us':'5551234567@s.whatsapp.net');
    if(i%2)Object.assign(m.key,{participant:'42000000@lid',participantAlt:'5551234567:2@s.whatsapp.net'});
    m.message={conversation:cmd};
    await bot.deliver('notify',m);
    at+=6000;
  }
  assert.equal(bot.handled.length,5);
  assert.match(bot.sent.at(-2).content.text,/5 por minuto/);
  assert.equal(bot.sent.at(-1).content.react.text,"⚠️");
  assert.equal(new Set(bot.limitChecks.map(check=>check.id)).size,1);
});

test('activar los stickers en privado no abre un chatbot privado previamente desactivado', async()=>{
  const bot=await startBot(noop,{allowed:true,nexusPrivate:false,chatbotEnabled:true,stickerLimits:true});
  for (const text of ['hola','#chat hola','#voz','#sticker']) {
    const m=message('independent-'+text,'1007654321@s.whatsapp.net');
    m.message={conversation:text};
    await bot.deliver('notify',m);
  }
  assert.deepEqual(bot.aiHandled,[]);
  assert.deepEqual(bot.handled.map(key=>key.id),['independent-#sticker']);
  assert.equal(bot.limitChecks.length,1);
});

test('los cambios del registro reaccionan y los errores de ejecución avisan con ⚠️', async () => {
  const group = '777@g.us';
  const bot = await startBot(() => { throw Error('conversión fallida'); }, { adminGroupJid: group, immediateSends: true, expectedErrors: ['[Comando] #s | falló'] });
  for (const [cmd, expected] of [['#on','✅'], ['#off','✅'], ['#voz on','✅'], ['#voz off','✅']]) {
    const m = message(cmd, group);
    m.key.fromMe = true;
    m.message = { conversation: cmd };
    await bot.deliver('notify', m);
    const reaction = bot.sent.at(cmd === '#on' ? -2 : -1).content.react;
    assert.equal(reaction.text, expected);
    assert.equal(reaction.key.id, cmd);
    if (cmd === '#on') {
      assert.match(bot.sent.at(-1).content.text, /Último modo activo: 💬 \*Texto\*/);
      assert.match(bot.sent.at(-1).content.text, /🔇 \*Contactos silenciados\*/);
    }
  }
  const removed = message('removed', group);
  removed.key.fromMe = true;
  removed.message = { conversation: '#bot on' };
  await bot.deliver('notify', removed);
  assert.equal(bot.sent.length, 5);
  assert.deepEqual(bot.controlEvents, ['on', 'off', 'voice', 'voice-off']);
  await bot.deliver('notify', message('failed'));
  assert.equal(bot.sent.at(-1).content.react.text, '⚠️');
  assert.equal(bot.sent.at(-1).content.react.key.id, 'failed');
  assert.equal(bot.sent.filter(item => item.content.text).length, 1);
});

test('un control de Nexus fallido reacciona con ❌ y los otros comandos del chatbot con ⚠️', async () => {
  const bot = await startBot(noop, {
    immediateSends: true, chatbotEnabled: true,
    assistantHandler: () => { throw Error('Firebase no disponible'); },
    expectedErrors: ['[Comando] #chat | falló', '[Comando] #chat | falló'],
  });
  for (const [i, command, expected] of [[1, '#off', '❌'], [2, '#chat hola', '⚠️']]) {
    const m = message('control-' + i);
    m.key.fromMe = true;
    m.message = { conversation: command };
    await bot.deliver('notify', m);
    assert.equal(bot.sent.at(-1).content.react.text, expected);
    assert.equal(bot.sent.at(-1).content.react.key.id, m.key.id);
  }
});

test('la lista de #on se entrega al registro del dueño desde otro privado', async () => {
  const group = '777@g.us';
  const bot = await startBot(noop, {
    adminGroupJid: group, immediateSends: true,
    mutedEntries: [{ jid: '112233@lid', phone: '593900000001', name: 'Ana' }],
    assistantHandler: async (m, s, reply, g, b, o, batch, typing, options) => {
      await options.activateReply('voice', { informational: true });
    },
  });
  const incoming = message('private-on', firstChat);
  incoming.key.fromMe = true;
  incoming.message = { conversation: '#on' };
  await bot.deliver('notify', incoming);
  assert.equal(bot.sent.length, 1);
  assert.equal(bot.sent[0].jid, group);
  assert.match(bot.sent[0].content.text, /Último modo activo: 🎙️ \*Voz\*/);
  assert.match(bot.sent[0].content.text, /Ana \(\+593900000001\)/);
  assert.doesNotMatch(bot.sent[0].content.text, /@lid/);
});

test('stickers arrancan con Firebase indisponible y quedan fuera del antispam de Nexus', async () => {
  const observed = [];
  const bot = await startBot(() => true, {
    firebaseUnavailable: true,
    spamObserver: (_message, {body}) => { observed.push(body); },
  });
  await bot.deliver('notify', message('sticker-sin-firebase'));
  assert.deepEqual(bot.handled.map(key => key.id), ['sticker-sin-firebase']);
  assert.deepEqual(observed, []);
  const chat = message('chat-normal');
  chat.message = {conversation: 'hola'};
  await bot.deliver('notify', chat);
  assert.deepEqual(observed, ['hola']);
});
