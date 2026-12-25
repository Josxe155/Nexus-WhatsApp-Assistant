'use strict';

// Modo independiente por chat: apagado por defecto, solo en privado.
const { getChatbotSettings, setChatbotSetting } = require('./firebase');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const privateChat = jid => /@(s\.whatsapp\.net|lid)$/.test(String(jid || ''));
let ttsModule;
async function voiceEnabled(jid) {
  return privateChat(jid) && (await getChatbotSettings(jid))?.voiceEnabled === true;
}
async function setVoiceEnabled(jid, enabled) {
  if (!privateChat(jid)) return false;
  await setChatbotSetting(jid, 'voiceEnabled', enabled === true);
  return enabled === true;
}
async function sendVoiceReply(sock, message, text, { loadTTS = () => ttsModule ||= import(pathToFileURL(path.resolve(__dirname, '../src/modulos/tts.js')).href) } = {}) {
  const jid = message?.key?.remoteJid;
  if (!privateChat(jid) || !text || !await voiceEnabled(jid)) return false;
  const tts = await loadTTS();
  const clean = tts.limpiarParaAudio(text);
  if (!clean) return false;
  // Dividir en notas breves para respetar el límite de duración del motor.
  let remaining = clean;
  while (remaining) {
    if (!await voiceEnabled(jid)) return false;
    let n = Math.min(700, remaining.length);
    if (n < remaining.length) {
      const space = remaining.lastIndexOf(' ', n);
      if (space > 400) n = space;
    }
    const piece = remaining.slice(0, n);
    remaining = remaining.slice(n).trimStart();
    const audio = await tts.crearAudioTTS(piece, { completa: true });
    if (!await voiceEnabled(jid)) return false;
    await sock.sendMessage(jid, { audio: audio.buffer, mimetype: audio.mimetype, ptt: audio.ptt }, { quoted: message });
  }
  return true;
}
module.exports = { privateChat, voiceEnabled, setVoiceEnabled, sendVoiceReply };
