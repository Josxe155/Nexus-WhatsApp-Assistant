'use strict';

// Pide los pendientes en lotes de 100. Baileys solo pide el primero. El siguiente se pide cuando
// el anterior llegó y se confirmó, nunca por adelantado. OFFLINE_BATCH=0 lo desactiva.

const logger = require('./logger');

const DEFAULT_BATCH = 100;
// Pendientes sin confirmar tolerados antes de pedir el siguiente lote.
const MAX_UNCONFIRMED = 10;
// Sin mensajes durante este tiempo, se pide el siguiente lote aunque falten confirmaciones.
const IDLE_REQUEST_MS = 2000;
const CONFIRM_LOGS = new Set(['sent ack', 'sending receipt for messages']);

let confirmed = 0;

function batchSize() {
  const value = Number(process.env.OFFLINE_BATCH);
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_BATCH;
}

function countConfirmations(baileysLogger) {
  const original = baileysLogger.debug;
  baileysLogger.debug = function debug(obj, msg, ...rest) {
    if (CONFIRM_LOGS.has(msg)) confirmed++;
    return original.call(this, obj, msg, ...rest);
  };
  return baileysLogger;
}

function installOfflineBatch(sock) {
  const size = batchSize();
  if (!size) return;
  let active = false;
  let requested = 0;
  let received = 0;
  let confirmedAtStart = 0;
  let lastArrival = 0;
  let timer = null;

  const stop = () => {
    active = false;
    clearInterval(timer);
    timer = null;
  };

  const requestNext = () => {
    requested += size;
    sock.sendNode({
      tag: 'ib',
      attrs: {},
      content: [{ tag: 'offline_batch', attrs: { count: String(size) } }],
    }).catch(error => logger.warn(`No se pudo pedir el siguiente lote de pendientes: ${error.message}`));
  };

  const check = () => {
    if (!active || received < requested) return;
    const unconfirmed = received - (confirmed - confirmedAtStart);
    if (unconfirmed <= MAX_UNCONFIRMED || Date.now() - lastArrival >= IDLE_REQUEST_MS) requestNext();
  };

  sock.ws.on('CB:ib,,offline_preview', () => {
    active = true;
    requested = 100; // lote inicial de Baileys
    received = 0;
    confirmedAtStart = confirmed;
    lastArrival = Date.now();
    clearInterval(timer);
    timer = setInterval(check, 100);
  });

  sock.ws.on('frame', (node) => {
    if (!active || node?.attrs?.offline == null) return;
    received++;
    lastArrival = Date.now();
  });

  sock.ev.on('connection.update', ({ connection, receivedPendingNotifications }) => {
    if (receivedPendingNotifications === true || connection === 'close') stop();
  });
}

module.exports = { installOfflineBatch, countConfirmations };
