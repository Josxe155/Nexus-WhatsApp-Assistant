'use strict';

const logger = require('./logger');

const MAX_BAR = 20;
const MIN_BAR = 5;
const DRAW_GAP_MS = 150;
const CLEAR_LINE = '\r\x1b[K';
// Tiempo sin avance tras el cual se reconecta. Si WhatsApp corta la entrega sin avisar el fin,
// el bot no recibe nada más, ni mensajes nuevos.
const STALL_MS = 45000;
const CHECK_MS = 5000;
const MAX_STALL_RECONNECTS = 3;

// Las confirmaciones de pendientes procesados cuentan como avance.
const PROGRESS_LOGS = new Set(['sent ack', 'sending receipt for messages']);

// Persiste entre conexiones para limitar las reconexiones.
let stallReconnects = 0;
let lastConfirm = 0;

function watchConfirmations(baileysLogger) {
  const original = baileysLogger.debug;
  baileysLogger.debug = function debug(obj, msg, ...rest) {
    if (PROGRESS_LOGS.has(msg)) lastConfirm = Date.now();
    return original.call(this, obj, msg, ...rest);
  };
  return baileysLogger;
}

function previewTotal(node) {
  const child = Array.isArray(node?.content) ? node.content.find((c) => c?.tag === 'offline_preview') : null;
  const attrs = child?.attrs || node?.attrs || {};
  if (Number(attrs.count) > 0) return Number(attrs.count);
  return Object.values(attrs).reduce((sum, v) => sum + (Number(v) || 0), 0);
}

function stallError() {
  const error = new Error('La carga de mensajes pendientes se detuvo');
  error.output = { statusCode: 515 };
  return error;
}

function installPendingProgress(sock) {
  const tty = process.stdout.isTTY;
  const rawWrite = process.stdout.write.bind(process.stdout);
  let total = 0;
  let done = 0;
  let active = false;
  let lastDraw = 0;
  let line = '';
  let patched = false;
  let watchdog = null;
  let startedAt = 0;
  let lastArrival = 0;
  let cpuAtStart = null;
  const kinds = {};

  const kindOf = (node) => {
    const from = String(node?.attrs?.from || '');
    if (node?.tag === 'receipt') return 'confirmaciones';
    if (node?.tag === 'notification') return 'avisos';
    if (node?.tag === 'call') return 'llamadas';
    if (from.endsWith('@g.us')) return 'grupos';
    if (from.endsWith('@broadcast')) return 'estados';
    if (from.endsWith('@newsletter')) return 'canales';
    if (node?.tag === 'message') return 'privados';
    return 'otros';
  };

  const seconds = () => Math.max(1, Math.round((Date.now() - startedAt) / 1000));
  const shown = () => (total ? `${done} de ${total}` : `${done}`);

  const report = () => {
    const parts = Object.entries(kinds)
      .sort((a, b) => b[1] - a[1])
      .map(([kind, n]) => `${kind} ${n}`)
      .join(', ');
    const cpu = process.cpuUsage(cpuAtStart || undefined);
    const cpuSeconds = Math.round((cpu.user + cpu.system) / 1e5) / 10;
    const perSecond = Math.round(done / ((Date.now() - startedAt) / 1000));
    logger.info(`Carga terminada: ${done} en ${seconds()} s (${perSecond} por segundo), CPU ${cpuSeconds} s${parts ? ` (${parts})` : ''}.`);
  };

  const render = () => {
    const cols = (process.stdout.columns || 80) - 1;
    if (total > 0) {
      const counter = ` ${Math.min(done, total)}/${total}`;
      const label = 'Cargando mensajes ';
      const barWidth = Math.max(MIN_BAR, Math.min(MAX_BAR, cols - label.length - counter.length - 2));
      const filled = Math.round((Math.min(done, total) / total) * barWidth);
      return `${label}[${'#'.repeat(filled)}${'-'.repeat(barWidth - filled)}]${counter}`.slice(0, cols);
    }
    return `Cargando mensajes... ${done}`.slice(0, cols);
  };

  const patch = () => {
    if (patched) return;
    patched = true;
    process.stdout.write = (chunk, ...rest) => {
      if (!line) return rawWrite(chunk, ...rest);
      rawWrite(CLEAR_LINE);
      const result = rawWrite(chunk, ...rest);
      rawWrite(line);
      return result;
    };
  };

  const unpatch = () => {
    if (!patched) return;
    patched = false;
    process.stdout.write = rawWrite;
  };

  const draw = (force = false) => {
    if (!tty || !active) return;
    const now = Date.now();
    if (!force && now - lastDraw < DRAW_GAP_MS) return;
    lastDraw = now;
    patch();
    line = render();
    rawWrite(`${CLEAR_LINE}${line}`);
  };

  const stop = () => {
    clearInterval(watchdog);
    watchdog = null;
    if (!active) return false;
    active = false;
    if (line) rawWrite(CLEAR_LINE);
    line = '';
    unpatch();
    return true;
  };

  const checkStall = () => {
    const lastProgress = Math.max(lastArrival, lastConfirm);
    if (!active || Date.now() - lastProgress < STALL_MS) return;
    const waited = Math.round((Date.now() - lastProgress) / 1000);
    stop();
    if (stallReconnects >= MAX_STALL_RECONNECTS) {
      logger.warn(`WhatsApp dejó de mandar mensajes pendientes hace ${waited} s (${shown()}). Ya se reconectó ${MAX_STALL_RECONNECTS} veces; se sigue esperando.`);
      return;
    }
    stallReconnects++;
    logger.warn(`WhatsApp dejó de mandar mensajes pendientes hace ${waited} s (${shown()}). Reconectando para seguir cargando.`);
    Promise.resolve(sock.end(stallError())).catch(() => {});
  };

  sock.ws.on('CB:ib,,offline_preview', (node) => {
    total = previewTotal(node);
    done = 0;
    startedAt = Date.now();
    lastArrival = startedAt;
    cpuAtStart = process.cpuUsage();
    active = true;
    clearInterval(watchdog);
    watchdog = setInterval(checkStall, CHECK_MS);
    draw(true);
  });

  sock.ws.on('frame', (node) => {
    if (!active || node?.attrs?.offline == null) return;
    done++;
    lastArrival = Date.now();
    const kind = kindOf(node);
    kinds[kind] = (kinds[kind] || 0) + 1;
    draw(done >= total);
  });

  sock.ev.on('connection.update', ({ connection, receivedPendingNotifications }) => {
    if (receivedPendingNotifications === true) {
      stallReconnects = 0;
      if (stop()) report();
    }
    if (connection === 'close' && stop()) {
      logger.warn(`Carga de mensajes interrumpida en ${shown()}. Al reconectar, WhatsApp manda lo que falta.`);
    }
  });
}

module.exports = { installPendingProgress, watchConfirmations };
