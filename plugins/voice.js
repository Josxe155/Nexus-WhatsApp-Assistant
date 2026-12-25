'use strict';
const { privateChat } = require('../services/voice');
const { getChatbotMode, setChatbotMode } = require('../services/firebase');
const { updateAssistantProfileStatus } = require('../utils/profileStatus');

async function handler(message, sock, reply, isGroup, body, owner = false,_batch,_typing,{liveAction=true}={}) {
  const jid = message?.key?.remoteJid;
  if (isGroup || !privateChat(jid)) return;
  const arg = body.trim().split(/\s+/).slice(1).join(' ').toLowerCase();
  if (arg === 'on' || arg === 'off') {
    if(!liveAction)return;
    if (!owner) return reply('⛔ Solo el propietario puede cambiar el modo global.');
    if (arg === 'on') {
      await setChatbotMode('voice');
      await updateAssistantProfileStatus(sock, true, console, true);
      return reply('🔊 *Nexus activado: solo voz.* Solo chats privados habilitados. #on para solo texto; #off para apagar respuestas automáticas; @Nexus sigue disponible en privados no silenciados.');
    }
    const mode = await setChatbotMode('voice-off');
    if (mode === 'off') return reply('⏸️ Nexus ya está apagado. Usa #on para activarlo con solo texto.');
    await updateAssistantProfileStatus(sock, true, console, true);
    return reply('✅ *Modo global: solo texto.* El audio queda desactivado.');
  }
  const mode = await getChatbotMode();
  return reply(`🎙️ Modo global: ${mode === 'voice' ? 'Solo voz' : mode === 'text' ? 'Solo texto' : 'Apagado'}.\n#voz on — Solo voz (Google TTS recibe las respuestas).\n#on — Solo texto.\n#off — Apagar respuestas automáticas.\nSolo el propietario cambia estos modos; no funcionan en grupos.`);
}
module.exports = { command: '#voz', aliases: ['#tts'], handler };
