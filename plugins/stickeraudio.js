'use strict';

const fs = require('fs').promises;
const crypto = require('crypto');
const webpmux = require('node-webpmux');
const logger = require('../utils/logger');
const { downloadContentFromMessage } = require('../utils/baileys');
const { downloadToFile } = require('../utils/downloadFile');
const { sendReaction, unwrapMessage, filepathTemp } = require('../utils/common');
const { sendSoundSticker } = require('../utils/soundSticker');
const { withUploadRetry, requireStickerDelivery } = require('../utils/mediaUpload');
const { stickerSeconds } = require('../config/settings');
const { extractAudio } = require('./stickers');

const WAIT_MS = 2 * 60 * 1000;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const DOWNLOAD_TIMEOUT = 60 * 1000;

const pending = new Map();

const senderOf = (message) => (message.key.participant || message.key.remoteJid).replace(/:\d+@/, '@');
const pendingKey = (message) => `${message.key.remoteJid}|${senderOf(message)}`;

function quotedTarget(message) {
  const m = unwrapMessage(message.message);
  const quoted = unwrapMessage(m?.extendedTextMessage?.contextInfo?.quotedMessage);
  if (!quoted) return null;
  if (quoted.stickerMessage) return { sticker: quoted.stickerMessage };
  if (quoted.audioMessage) return { audio: { content: quoted.audioMessage, type: 'audio' } };
  const doc = quoted.documentMessage;
  if (doc && /^audio\//i.test(doc.mimetype || '')) return { audio: { content: doc, type: 'document' } };
  return null;
}

async function downloadSticker(stickerMsg) {
  const chunks = [];
  for await (const chunk of await downloadContentFromMessage(stickerMsg, 'sticker')) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const isWebp = (buf) => buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';

const EXIF_HEADER = Buffer.from([
  0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57,
  0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
]);

function readExifJson(exif) {
  const start = exif?.indexOf('{') ?? -1;
  const end = exif?.lastIndexOf('}') ?? -1;
  if (start < 0 || end < start) return {};
  try {
    return JSON.parse(exif.slice(start, end + 1).toString('utf8')) || {};
  } catch {
    return {};
  }
}

const KEPT_EXIF_FIELDS = ['sticker-pack-name', 'sticker-pack-publisher', 'emojis'];

// Un sticker con sonido trae en su EXIF el sound-sha256 del audio original, y WhatsApp
// no reproduce un audio distinto a ese.
// La copia conserva solo nombre, autor y emojis, con un id de paquete nuevo y sin XMP.
async function freshCopy(buf) {
  const img = new webpmux.Image();
  await img.load(buf);
  const old = readExifJson(img.exif);
  const data = { 'sticker-pack-id': crypto.randomBytes(32).toString('hex') };
  for (const k of KEPT_EXIF_FIELDS) if (old[k] !== undefined) data[k] = old[k];
  const json = Buffer.from(JSON.stringify(data), 'utf8');
  img.exif = Buffer.concat([EXIF_HEADER, json]);
  img.exif.writeUInt32LE(json.length, 14);
  img.xmp = undefined;
  return img.save(null);
}

function takePending(key) {
  const job = pending.get(key);
  if (!job) return {};
  clearTimeout(job.timer);
  pending.delete(key);
  return job;
}

function savePending(key, part, reply) {
  const timer = setTimeout(() => {
    pending.delete(key);
    reply('*⌛ Tiempo agotado*\n\nVuelve a usar `#s-audio`.');
  }, WAIT_MS);
  timer.unref?.();
  pending.set(key, { ...part, timer });
}

async function buildSoundSticker(sock, message, reply, { sticker, audio }, seconds) {
  const input = filepathTemp('saud_in', '.audio');
  sendReaction(sock, message, '⏳');
  try {
    await downloadToFile(audio.content, audio.type, input, { maxBytes: MAX_AUDIO_BYTES, timeoutMs: DOWNLOAD_TIMEOUT });
    const sound = await extractAudio(input, seconds);
    if (!sound) {
      await sendReaction(sock, message, '⚠️');
      return reply('*❌ No se pudo leer el audio*\n\nPrueba con otra nota de voz o audio.');
    }
    requireStickerDelivery(await withUploadRetry(sock, () => sendSoundSticker(sock, message.key.remoteJid, { sticker, ...sound }, { quoted: message })));
    await sendReaction(sock, message, '✅');
    return true;
  } catch (e) {
    logger.error(`[#s-audio] ${e?.stack || e}`);
    await sendReaction(sock, message, '⚠️');
    if (e.tooBig) return reply(`*⚠️ Audio demasiado grande*\n\nEl límite es de ${MAX_AUDIO_BYTES / 1048576} MB.`);
    await reply(e.userMsg || '*❌ Error al agregar el sonido*\n\nInténtalo de nuevo.');
  } finally {
    await fs.unlink(input).catch(() => {});
  }
}

const handler = async (message, sock, reply, _isGroup, _body, owner = false) => {
  const target = quotedTarget(message);
  if (!target) {
    return reply('*Sonido para sticker*\n\nResponde al sticker y luego al audio con `#s-audio`.', { failed: true });
  }

  const key = pendingKey(message);
  const part = { ...target };
  if (part.sticker) {
    try {
      part.sticker = await downloadSticker(part.sticker);
    } catch (e) {
      logger.error(`[#s-audio] No se pudo bajar el sticker: ${e.message}`);
      return reply('*❌ Error de descarga*\n\nNo se pudo descargar el sticker.');
    }
    if (!isWebp(part.sticker)) return reply('*⚠️ Sticker no compatible*\n\nEste tipo de sticker no admite sonido.');
    try {
      part.sticker = await freshCopy(part.sticker);
    } catch (e) {
      logger.warn(`[#s-audio] No se pudo renovar el id del sticker: ${e.message}`);
    }
  }

  const saved = takePending(key);
  const job = { sticker: part.sticker || saved.sticker, audio: part.audio || saved.audio };
  if (job.sticker && job.audio) return buildSoundSticker(sock, message, reply, job, stickerSeconds(owner));

  savePending(key, job, reply);
  await sendReaction(sock, message, '☑️');
  await reply(job.sticker
    ? `*Sticker elegido*\n\nResponde al audio con \`#s-audio\`.\n\n_Máximo ${stickerSeconds(owner)} s._`
    : '*Audio elegido*\n\nResponde al sticker con `#s-audio`.');
};

module.exports = {
  command: '#s-audio',
  aliases: ['#sonido'],
  handler,
};
