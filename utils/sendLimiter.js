'use strict';

const logger = require('./logger');
const { hasPriority } = require('./ffmpegQueue');

const STICKER_PER_MIN = 20;
const STICKER_GAP_MS = [1000, 3000];
const GENERAL_GAP_MS = [250, 750];
const DROP_REACTIONS_AT = 15;
const PAUSE_MS = 3 * 60 * 1000;
const MAX_PAUSE_MS = 6 * 60 * 1000;
const STRIKE_RESET_MS = 30 * 60 * 1000;
const MAX_RETRIES = 3;
const sendMethods = new WeakMap();
const connectionRunners = new WeakMap();
const verifyBeforeSend = Symbol('verifyBeforeSend');

const lanes = global.__sendLimiter || (global.__sendLimiter = {
  sticker: { queue: [], running: false, lastAt: 0, sent: [], gap: STICKER_GAP_MS, perMin: STICKER_PER_MIN },
  general: { queue: [], running: false, lastAt: 0, sent: [], gap: GENERAL_GAP_MS, perMin: 0 },
  assistant: { queue: [], running: false, lastAt: 0, sent: [], gap: [0, 0], perMin: 0 },
});
lanes.assistant ||= { queue: [], running: false, lastAt: 0, sent: [], gap: [0, 0], perMin: 0 };

// Si WhatsApp responde rate-overlimit, todos los envíos se pausan y el mensaje que falló
// vuelve al frente de la cola, así no se pierde el sticker ya convertido.
const pause = global.__sendPause || (global.__sendPause = { until: 0, strikes: 0 });

const rand = ([min, max]) => min + Math.random() * (max - min);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pump(lane) {
  if (lane.running) return;
  lane.running = true;
  try {
    while (lane.queue.length) {
      let wait = lane.lastAt + rand(lane.gap) - Date.now();
      if (lane.perMin) {
        const now = Date.now();
        while (lane.sent.length && now - lane.sent[0] >= 60000) lane.sent.shift();
        if (lane.sent.length >= lane.perMin) wait = Math.max(wait, lane.sent[0] + 60000 - now);
      }
      if (wait > 0) await sleep(wait);
      while (pause.until > Date.now()) await sleep(pause.until - Date.now());

      const job = lane.queue.shift();
      try {
        const started = await job.withConnectedSocket(sock => {
          lane.lastAt = Date.now();
          if (lane.perMin) lane.sent.push(lane.lastAt);
          Promise.resolve(job.fn(sendMethods.get(sock), sock)).then(job.resolve, err => retryOrFail(lane, job, err));
          return true;
        });
        if (!started) job.resolve();
      } catch (error) {
        job.reject(error);
      }
    }
  } finally {
    lane.running = false;
  }
}

function isRateOverlimit(err) {
  return err?.data === 429 || /rate-overlimit/i.test(err?.message || '');
}

// Pausa 3 min, y 6 si WhatsApp insiste; vuelve a 3 tras 30 min sin avisos.
function pauseSending() {
  const now = Date.now();
  if (now < pause.until) return;
  if (now - pause.until > STRIKE_RESET_MS) pause.strikes = 0;
  const ms = Math.min(PAUSE_MS * 2 ** pause.strikes, MAX_PAUSE_MS);
  pause.strikes++;
  pause.until = now + ms;
  logger.warn(`WhatsApp respondió rate-overlimit (demasiadas solicitudes). El bot deja de enviar ${Math.round(ms / 60000)} min para no arriesgar un baneo.`);
}

// Las reacciones se descartan; el resto se reintenta hasta 3 veces sin volver a convertirlo.
function retryOrFail(lane, job, err) {
  if (!isRateOverlimit(err)) return job.reject(err);
  pauseSending();
  if (job.kind === 'reaction') return job.resolve(undefined);
  if (job.retries >= MAX_RETRIES) return job.reject(err);
  job.retries++;
  lane.queue.unshift(job);
  pump(lane);
}

function schedule(kind, withConnectedSocket, fn) {
  const urgent = hasPriority();
  if (kind === 'reaction' && !urgent && lanes.general.queue.length >= DROP_REACTIONS_AT) {
    return Promise.resolve(undefined);
  }
  const lane = kind === 'sticker' ? lanes.sticker : kind === 'assistant' ? lanes.assistant : lanes.general;
  return new Promise((resolve, reject) => {
    const job = { kind, withConnectedSocket, fn, resolve, reject, urgent, retries: 0 };
    const i = urgent ? lane.queue.findIndex((j) => !j.urgent) : -1;
    lane.queue.splice(i < 0 ? lane.queue.length : i, 0, job);
    if (lane.queue.length % 10 === 0) {
      logger.info(`[sendLimiter] ${lane.queue.length} envíos en espera (${kind === 'sticker' ? 'stickers' : 'mensajes'}).`);
    }
    pump(lane);
  });
}

function kindOfContent(content) {
  if (content?.sticker) return 'sticker';
  if (content?.react) return 'reaction';
  return 'general';
}

function kindOfMessage(message) {
  if (message?.stickerMessage || message?.audioStickerMessage) return 'sticker';
  if (message?.reactionMessage) return 'reaction';
  return 'general';
}

function installSendLimiter(sock, withConnectedSocket = run => run(sock)) {
  if (!sock || sendMethods.has(sock)) return sock;
  sendMethods.set(sock, {
    sendMessage: sock.sendMessage.bind(sock),
    relayMessage: sock.relayMessage.bind(sock),
  });
  connectionRunners.set(sock, withConnectedSocket);
  sock.sendMessage = (jid, content, options) => {
    const verify = options?.[verifyBeforeSend];
    if (!verify) return schedule(kindOfContent(content), withConnectedSocket, methods => methods.sendMessage(jid, content, options));
    const { [verifyBeforeSend]: _, ...nativeOptions } = options;
    return schedule(kindOfContent(content), withConnectedSocket, async (methods, currentSock) => {
      await verify(currentSock);
      return methods.sendMessage(jid, content, nativeOptions);
    });
  };

  sock.relayMessage = (jid, message, options) =>
    schedule(kindOfMessage(message), withConnectedSocket, methods => methods.relayMessage(jid, message, options));

  return sock;
}

// Canal independiente para respuestas del chatbot: no espera la cola de stickers ni la cola general.
// Conserva la protección global cuando WhatsApp devuelve un error de límite de envío.
function sendAssistantMessage(sock, jid, content, options) {
  const runner = connectionRunners.get(sock);
  const methods = sendMethods.get(sock);
  if (!runner || !methods) return sock.sendMessage(jid, content, options);
  return schedule('assistant', runner, (nativeMethods) => nativeMethods.sendMessage(jid, content, options));
}

// Comprueba la autorización después de esperar en cola, incluso en cada reintento.
async function sendVerifiedMessage(sock, jid, content, options, verify) {
  if (!connectionRunners.has(sock)) {
    await verify(sock);
    return sock.sendMessage(jid, content, options);
  }
  return sock.sendMessage(jid, content, { ...options, [verifyBeforeSend]: verify });
}

module.exports = { installSendLimiter, sendAssistantMessage, sendVerifiedMessage };
