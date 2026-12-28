'use strict';

const crypto = require('crypto');
const logger = require('../utils/logger');
const { loadBaileys, downloadContentFromMessage } = require('../utils/baileys');
const { sendReaction, unwrapMessage } = require('../utils/common');
const { withUploadRetry } = require('../utils/mediaUpload');
const { findSoundStickerAudio } = require('../utils/soundSticker');

const STICKER_ANNOTATION = 11;
const WAIT_MS = 2 * 60 * 1000;

const pending = new Map();

const bare = (jid) => (jid || '').replace(/:\d+@/, '@');
const senderOf = (message) => bare(message.key.participant || message.key.remoteJid);
const pendingKey = (message) => `${message.key.remoteJid}|${senderOf(message)}`;

function quotedTarget(message, sock) {
  const m = unwrapMessage(message.message);
  const ctx = m?.extendedTextMessage?.contextInfo;
  const quoted = unwrapMessage(ctx?.quotedMessage);
  if (!quoted || !ctx.stanzaId) return null;
  if (quoted.stickerMessage) {
    const audio = quoted.stickerMessage.audioMessage || findSoundStickerAudio(ctx.stanzaId);
    return { sticker: quoted.stickerMessage, audio };
  }

  const jid = message.key.remoteJid;
  const fromMe = [sock.user?.id, sock.user?.lid].some((j) => j && bare(j) === bare(ctx.participant));
  const participant = jid.endsWith('@g.us') && !fromMe ? ctx.participant : undefined;
  return { target: { remoteJid: jid, fromMe, id: ctx.stanzaId, participant } };
}

async function downloadSticker(stickerMsg) {
  const chunks = [];
  for await (const chunk of await downloadContentFromMessage(stickerMsg, 'sticker')) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const isWebp = (buf) => buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';

// WhatsApp muestra la reacción con sticker cuando el sticker va en associatedChildMessage
// y messageContextInfo lo asocia al mensaje con el tipo STICKER_ANNOTATION.
// No se muestra si el mensaje de destino también es un sticker.
async function sendStickerReaction(sock, jid, targetKey, sticker, audio) {
  const { generateWAMessageContent, generateMessageIDV2 } = await loadBaileys();
  const { stickerMessage } = await generateWAMessageContent({ sticker }, { upload: sock.waUploadToServer });

  if (audio?.mediaKey) stickerMessage.audioMessage = audio;

  const content = Object.create({ stickerMessage });
  content.associatedChildMessage = { message: { stickerMessage } };
  content.messageContextInfo = {
    messageSecret: crypto.randomBytes(32),
    messageAssociation: { associationType: STICKER_ANNOTATION, parentMessageKey: targetKey },
  };

  const messageId = generateMessageIDV2(sock.user?.id);
  await sock.relayMessage(jid, content, { messageId });
  return messageId;
}

function takePending(key) {
  const job = pending.get(key);
  if (!job) return null;
  clearTimeout(job.timer);
  pending.delete(key);
  return job;
}

function savePending(key, sticker, audio, sock, message) {
  const timer = setTimeout(() => {
    pending.delete(key);
    sendReaction(sock, message, '⚠️');
  }, WAIT_MS);
  timer.unref?.();
  pending.set(key, { sticker, audio, timer });
}

const USAGE = '*Reaccionar con sticker*\n\nResponde al sticker y luego al mensaje con `#sr`.';

const handler = async (message, sock, reply) => {
  const part = quotedTarget(message, sock);
  if (!part) return reply(USAGE, { failed: true });
  const key = pendingKey(message);

  if (part.sticker) {
    let sticker;
    try {
      sticker = await downloadSticker(part.sticker);
    } catch (e) {
      logger.error(`[#sr] No se pudo bajar el sticker: ${e.message}`);
      return reply('*❌ Error de descarga*\n\nNo se pudo descargar el sticker.');
    }
    if (!isWebp(sticker)) return reply('*⚠️ Sticker no compatible*\n\nEste tipo de sticker no se puede usar como reacción.');
    takePending(key);
    savePending(key, sticker, part.audio, sock, message);
    return sendReaction(sock, message, '☑️');
  }

  const job = takePending(key);
  if (!job) return reply(USAGE, { failed: true });

  try {
    await withUploadRetry(sock, () => sendStickerReaction(sock, message.key.remoteJid, part.target, job.sticker, job.audio));
    await sendReaction(sock, message, '✅');
  } catch (e) {
    logger.error(`[#sr] ${e?.stack || e}`);
    await sendReaction(sock, message, '⚠️');
    await reply('*❌ Error al reaccionar*\n\nInténtalo de nuevo.');
  }
};

module.exports = { command: '#sr', handler };
