'use strict';
const { privateChat, voiceEnabled, setVoiceEnabled } = require('../services/voice');

async function handler(message, sock, reply, isGroup, body) {
  const jid = message?.key?.remoteJid;
  if (isGroup || !privateChat(jid)) return;
  const arg = body.trim().split(/\s+/).slice(1).join(' ').toLowerCase();
  if (arg === 'on') {
    await setVoiceEnabled(jid, true);
    return reply('🔊 Voz activada en este chat. Las respuestas de Nexus se enviarán en texto y audio generado por Google TTS. Usa #voz off para desactivarlo.');
  }
  if (arg === 'off') {
    await setVoiceEnabled(jid, false);
    return reply('🔇 Voz desactivada. Seguirás recibiendo las respuestas de texto habituales.');
  }
  const enabled = await voiceEnabled(jid);
  return reply(`🎙️ Voz: ${enabled ? 'activada' : 'desactivada'}.\n#voz on — Activar texto + voz en este chat (Google TTS recibe el texto de respuesta).\n#voz off — Desactivar voz.\nNo cambia el estado del chatbot.`);
}
module.exports = { command: '#voz', aliases: ['#tts'], handler };
