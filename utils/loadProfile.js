'use strict';

// Perfil de la carga de pendientes: separa el tiempo esperando a WhatsApp del tiempo procesando (CPU y E/S).
// Desactivado por defecto. Se activa con LOAD_PROFILE=1.

const { performance } = require('perf_hooks');
const logger = require('./logger');

const SAMPLE_MS = 200;
// Confirmaciones que Baileys envía por cada pendiente procesado.
const ACK_MESSAGES = new Set(['sent ack', 'sending receipt for messages']);
const TAIL_LIMIT_MS = 30000;

function createLoadProfile() {
  if (process.env.LOAD_PROFILE !== '1') return { wrapLogger: l => l, install: () => {} };
  let acked = 0;

  const wrapLogger = (baileysLogger) => {
    const original = baileysLogger.debug;
    baileysLogger.debug = function debug(obj, msg, ...rest) {
      if (ACK_MESSAGES.has(msg)) acked++;
      return original.call(this, obj, msg, ...rest);
    };
    return baileysLogger;
  };

  const install = (sock) => {
    let received = 0;
    let startedAt = 0;
    let lastArrival = 0;
    let offlineDone = false;
    let offlineDoneAt = 0;
    let ackedAtStart = 0;
    let timer = null;
    let elu = null;
    let waiting = 0;
    let busyCpu = 0;
    let busyOther = 0;
    let maxBacklog = 0;

    const seconds = ms => Math.round(ms / 100) / 10;

    const finish = () => {
      clearInterval(timer);
      timer = null;
      const total = Date.now() - startedAt;
      logger.info(
        `Perfil de carga: ${seconds(total)} s en total. ` +
        `Esperando a WhatsApp ${seconds(waiting)} s. ` +
        `Procesando ${seconds(busyCpu + busyOther)} s (CPU ${seconds(busyCpu)} s, otras esperas ${seconds(busyOther)} s). ` +
        `Máximo atrasados ${maxBacklog}. ` +
        `Último pendiente recibido a los ${seconds(lastArrival - startedAt)} s.`
      );
    };

    const sample = () => {
      const delta = performance.eventLoopUtilization(elu);
      elu = performance.eventLoopUtilization();
      const elapsed = delta.active + delta.idle;
      const backlog = received - (acked - ackedAtStart);
      if (backlog > maxBacklog) maxBacklog = backlog;
      if (backlog > 0) {
        busyCpu += delta.active;
        busyOther += delta.idle;
      } else {
        waiting += elapsed;
      }
      if (offlineDone && (backlog <= 0 || Date.now() - offlineDoneAt > TAIL_LIMIT_MS)) finish();
    };

    sock.ws.on('CB:ib,,offline_preview', () => {
      if (timer) return;
      startedAt = Date.now();
      lastArrival = startedAt;
      ackedAtStart = acked;
      elu = performance.eventLoopUtilization();
      timer = setInterval(sample, SAMPLE_MS);
    });

    sock.ws.on('frame', (node) => {
      if (!timer || node?.attrs?.offline == null) return;
      received++;
      lastArrival = Date.now();
    });

    sock.ev.on('connection.update', ({ connection, receivedPendingNotifications }) => {
      if (!timer) return;
      if (connection === 'close') return finish();
      if (receivedPendingNotifications === true && !offlineDone) {
        offlineDone = true;
        offlineDoneAt = Date.now();
      }
    });
  };

  return { wrapLogger, install };
}

module.exports = { createLoadProfile };
