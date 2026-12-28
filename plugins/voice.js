'use strict';
const { sendReaction } = require('../utils/common');
const logger = require('../utils/logger');
const { privateChat } = require('../services/voice');
const { getChatbotMode, setChatbotMode } = require('../services/firebase');
const { updateAssistantProfileStatus } = require('../utils/profileStatus');

async function handler(message, sock, reply, isGroup, body, owner = false,_batch,_typing,{liveAction=true}={}) {
  const jid = message?.key?.remoteJid;
  if (isGroup || !privateChat(jid)) return;
  const [, ...args] = body.trim().toLowerCase().split(/\s+/);
  const arg = args.join(' ');
  if (arg === 'on' || arg === 'off') {
    if(!liveAction)return;
    if (!owner) return sendReaction(sock, message, '❌');
    const target = arg === 'on' ? 'voice' : 'voice-off';
    const mode = await setChatbotMode(target);
    await updateAssistantProfileStatus(sock, mode !== 'off', logger, true);
    return sendReaction(sock, message, '✅');
  }
  if (arg) return liveAction ? sendReaction(sock, message, '❌') : undefined;
  const mode = await getChatbotMode();
  return reply(`🎙️ Modo global: ${mode === 'voice' ? 'Solo voz' : mode === 'text' ? 'Solo texto' : 'Apagado'}.\n#voz on — Solo voz (Google TTS recibe las respuestas).\n#voz off — Quitar el modo de voz.\n#on — Activar Nexus en el modo guardado.\n#off — Apagar respuestas automáticas.\nSolo el propietario cambia estos modos; no funcionan en grupos.`);
}
module.exports = { command: '#voz', aliases: ['#tts'], handler };
