'use strict';

// Modo global exclusivo, limitado a conversaciones privadas.
const { getChatbotMode, isChatMuted } = require('./firebase');
const { cleanOutput }=require('./own-message-audit');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const privateChat = jid => /@(s\.whatsapp\.net|lid)$/.test(String(jid || ''));
let ttsModule;
async function voiceEnabled(jid) {
  return privateChat(jid) && (await getChatbotMode()) === 'voice' && !await isChatMuted(jid);
}
async function sendVoiceReply(sock, message, text, { onSent=()=>{}, loadTTS = () => ttsModule ||= import(pathToFileURL(path.resolve(__dirname, '../src/modulos/tts.js')).href) } = {}) {
  const jid = message?.key?.remoteJid;
  if (!privateChat(jid) || !text || !await voiceEnabled(jid)) return false;
  const tts = await loadTTS();
  const clean = tts.limpiarParaAudio(cleanOutput(text));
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
    const sent=await sock.sendMessage(jid, { audio: audio.buffer, mimetype: audio.mimetype, ptt: audio.ptt }, { quoted: message });
    if(!sent?.key?.id)throw new Error('Nota de voz sin confirmación; no se continuará ni se reintentará automáticamente.');
    onSent(jid,sent.key.id,'audio');
  }
  return true;
}
module.exports = { privateChat, voiceEnabled, sendVoiceReply };
