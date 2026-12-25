'use strict';
const { privateChat } = require('../services/voice');
const { getChatbotMode, setChatbotMode } = require('../services/firebase');
const { updateAssistantProfileStatus } = require('../utils/profileStatus');

async function handler(message, sock, reply, isGroup, body, owner = false) {
  const jid = message?.key?.remoteJid;
  if (isGroup || !privateChat(jid)) return;
  const arg = body.trim().split(/\s+/).slice(1).join(' ').toLowerCase();
  if (arg === 'on' || arg === 'off') {
    if (!owner) return reply('⛔ Solo el propietario puede cambiar el modo global.');
    if (arg === 'on') {
      await setChatbotMode('voice');
      await updateAssistantProfileStatus(sock, true, console, true);
      return reply('🔊 *Nexus activado globalmente: texto + voz.* Responderé en chats privados no silenciados. Google TTS recibe el texto de respuesta. Usa #on para solo texto o #off para apagar la IA.');
    }
    const mode = await getChatbotMode();
    if (mode === 'off') return reply('⏸️ Nexus ya está apagado. Usa #on para activarlo con solo texto.');
    await setChatbotMode('text');
    await updateAssistantProfileStatus(sock, true, console, true);
    return reply('✅ *Modo global: solo texto.* El audio queda desactivado.');
  }
  const mode = await getChatbotMode();
  return reply(`🎙️ Modo global: ${mode === 'voice' ? 'Texto + voz' : mode === 'text' ? 'Solo texto' : 'Apagado'}.\n#voz on — Texto + voz (Google TTS recibe las respuestas).\n#on — Solo texto.\n#off — Apagar IA.\nSolo el propietario cambia estos modos; no funcionan en grupos.`);
}
module.exports = { command: '#voz', aliases: ['#tts'], handler };
