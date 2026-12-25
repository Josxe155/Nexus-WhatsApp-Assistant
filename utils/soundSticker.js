'use strict';

const fs = require('fs');
const path = require('path');
const { Image } = require('node-webpmux');
const { unwrapMessage } = require('./common');

/** Envía un sticker con sonido. El audio debe ser Ogg Opus o M4A, de hasta 1 MB y 30 s. */
async function sendSoundSticker(sock, jid, { sticker, audio }, options = {}) {
  const image = new Image();
  await image.load(sticker);
  const sent = await sock.sendMessage(jid, { sticker, sound: audio, width: image.width, height: image.height }, options);
  rememberSoundSticker(sent);
  return sent;
}

const MAX_REMEMBERED = 300;
const AUDIO_FILE = path.join(__dirname, '..', 'config', 'soundStickers.json');
const BINARY_FIELDS = ['mediaKey', 'fileSha256', 'fileEncSha256', 'waveform'];
const NUMBER_FIELDS = ['fileLength', 'seconds', 'mediaKeyTimestamp'];
const TEXT_FIELDS = ['url', 'directPath', 'mimetype'];
const rememberedAudio = new Map();
let saveTimer = null;

const toNumber = (v) => Number(typeof v?.toNumber === 'function' ? v.toNumber() : v) || undefined;

function packAudio(audio) {
  const out = {};
  for (const k of TEXT_FIELDS) if (audio[k]) out[k] = String(audio[k]);
  for (const k of NUMBER_FIELDS) if (audio[k] != null) out[k] = toNumber(audio[k]);
  for (const k of BINARY_FIELDS) if (audio[k]?.length) out[k] = Buffer.from(audio[k]).toString('base64');
  return out;
}

function unpackAudio(data) {
  const out = { ...data };
  for (const k of BINARY_FIELDS) if (typeof data[k] === 'string') out[k] = Buffer.from(data[k], 'base64');
  return out;
}

function loadRemembered() {
  try {
    const saved = JSON.parse(fs.readFileSync(AUDIO_FILE, 'utf8'));
    for (const [id, data] of Object.entries(saved || {})) {
      if (data?.mediaKey) rememberedAudio.set(id, unpackAudio(data));
    }
  } catch {}
}

function saveRemembered() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const data = {};
    for (const [id, audio] of rememberedAudio) data[id] = packAudio(audio);
    fs.promises.writeFile(AUDIO_FILE, JSON.stringify(data)).catch(() => {});
  }, 2000);
  saveTimer.unref?.();
}

loadRemembered();

function rememberAudio(id, audioMessage) {
  if (!id || !audioMessage?.mediaKey) return;
  rememberedAudio.delete(id);
  rememberedAudio.set(id, audioMessage);
  if (rememberedAudio.size > MAX_REMEMBERED) rememberedAudio.delete(rememberedAudio.keys().next().value);
  saveRemembered();
}

function rememberSoundSticker(message) {
  const sticker = unwrapMessage(message?.message)?.stickerMessage;
  if (sticker?.audioMessage) rememberAudio(message.key?.id, sticker.audioMessage);
}

const findSoundStickerAudio = (id) => (id && rememberedAudio.get(id)) || null;

module.exports = { sendSoundSticker, rememberSoundSticker, findSoundStickerAudio };
