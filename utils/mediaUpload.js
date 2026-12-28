'use strict';

// Subidas a WhatsApp. Registra el motivo de cada fallo (Baileys solo informa el fallo total) y reintenta
// una vez con servidores nuevos por IPv4, por redes móviles con IPv6 defectuoso. Si funciona, sigue por IPv4.

const dns = require('dns');
const https = require('https');
const logger = require('./logger');

const RETRY_DELAY_MS = 2000;
const UPLOAD_WARNING = /^Error in uploading to (\S+)/;

function firstLine(text) {
  return String(text || '').split('\n')[0].trim();
}

function uploadReason(obj) {
  if (obj?.trace) return firstLine(obj.trace);
  if (obj?.uploadResult !== undefined) return `respuesta del servidor: ${JSON.stringify(obj.uploadResult)}`;
  return 'sin detalle';
}

function logUploadErrors(baileysLogger) {
  const original = baileysLogger.warn;
  baileysLogger.warn = function warn(obj, msg, ...rest) {
    const host = typeof msg === 'string' && UPLOAD_WARNING.exec(msg)?.[1];
    if (host) logger.warn(`No se pudo subir el archivo a ${host}: ${uploadReason(obj)}`);
    return original.call(this, obj, msg, ...rest);
  };
  return baileysLogger;
}

let ipv4Only = false;

function lookup(hostname, options, callback) {
  return dns.lookup(hostname, ipv4Only ? { ...options, family: 4 } : options, callback);
}

// Agente HTTPS de Baileys para subidas (fetchAgent).
const uploadAgent = new https.Agent({ keepAlive: true, lookup });

function useIpv4ForUploads() {
  if (ipv4Only) return;
  ipv4Only = true;
  uploadAgent.destroy();
}

const isUploadFailure = error => /Media upload failed/i.test(error?.message || '');

async function withUploadRetry(sock, send) {
  try {
    return await send();
  } catch (error) {
    if (!isUploadFailure(error) || typeof sock.refreshMediaConn !== 'function') throw error;
    logger.warn(`La subida a WhatsApp falló en todos los servidores. Reintentando con servidores nuevos${ipv4Only ? '' : ' y solo por IPv4'}.`);
    useIpv4ForUploads();
    await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
    await sock.refreshMediaConn(true);
    return send();
  }
}

function requireStickerDelivery(sent) {
  if (!sent?.key?.id) {
    throw Object.assign(new Error('Envío de sticker sin confirmación'), {
      userMsg: '*⚠️ Envío sin confirmar*\n\nWhatsApp no confirmó la entrega del sticker.',
    });
  }
  return sent;
}

module.exports = { logUploadErrors, withUploadRetry, requireStickerDelivery, isUploadFailure, uploadAgent };
