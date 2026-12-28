const fs = require('fs');
const path = require('path');

async function sendReaction(sock, message, emoji) {
  try {
    await sock.sendMessage(message.key.remoteJid, {
      react: { text: emoji, key: message.key },
    });
  } catch {}
}

function unwrapOnce(m) {
  return (
    m.ephemeralMessage?.message ||
    m.viewOnceMessage?.message ||
    m.viewOnceMessageV2?.message ||
    m.viewOnceMessageV2Extension?.message ||
    m.documentWithCaptionMessage?.message ||
    m.limitSharingMessage?.message ||
    m.editedMessage?.message ||
    m.associatedChildMessage?.message ||
    m.groupStatusMessage?.message ||
    m.groupStatusMessageV2?.message ||
    m.botInvokeMessage?.message ||
    m.audioStickerMessage?.message
  );
}

function unwrapMessage(m) {
  for (let i = 0; i < 5 && m; i++) {
    const inner = unwrapOnce(m);
    if (!inner) break;
    m = inner;
  }
  return m;
}

// Tipos de asociación que no son copia del mismo archivo (álbum, encuestas, estados…).
// Cualquier otro (5, 10, 12, 19, 22 o uno nuevo) es una copia HD y cuenta como el mismo mensaje.
const NOT_A_COPY_TYPES = new Set([0, 1, 2, 3, 4, 6, 7, 8, 9, 11, 13, 14, 15, 16, 17, 18]);

function isDualUploadType(type) {
  return Number.isInteger(type) && !NOT_A_COPY_TYPES.has(type);
}

function dualUploadParentId(message) {
  let m = message?.message;
  for (let i = 0; i < 6 && m; i++) {
    const assoc = m.messageContextInfo?.messageAssociation;
    if (isDualUploadType(assoc?.associationType)) {
      const parent = assoc.parentMessageKey;
      if (parent?.id && (!parent.remoteJid || parent.remoteJid === message.key.remoteJid)) return parent.id;
    }
    m = unwrapOnce(m);
  }
  return null;
}

function getMessageContent(message) {
  const m = unwrapMessage(message?.message);
  if (!m) return '';

  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  ).trim();
}

function filepathTemp(prefix, ext = '.tmp') {
  const name = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`;
  const dir = path.join(__dirname, '..', 'temp');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

function formatNexusActivation(mode) {
  const isVoice = mode === 'voice';
  const label = isVoice ? '🎙️ *Voz*' : '💬 *Texto*';
  const detail = isVoice ? 'Respuestas privadas en notas de voz.' : 'Respuestas privadas por escrito.';
  return `🟢 *Chatbot activado*\n\nÚltimo modo activo: ${label}\n${detail}`;
}

module.exports = { sendReaction, formatNexusActivation, getMessageContent, unwrapMessage, dualUploadParentId, filepathTemp };
