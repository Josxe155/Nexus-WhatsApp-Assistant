'use strict';

const {
  isChatMuted, setChatMuted, isChatbotEnabled, setChatbotEnabled,
} = require('../services/firebase');
const { respond } = require('../services/nwa-chatbot');
const { sendVoiceReply } = require('../services/voice');
const { updateAssistantProfileStatus } = require('../utils/profileStatus');

const command = '#chat';
const aliases = ['#ai', '#on', '#off', '#mute', '#unmute', '#estado'];

function senderIdOf(message) {
  return String(message.key.participant || message.key.remoteJid || '').replace(/:\d+@/, '@');
}
function privateChat(message) {
  return String(message.key.remoteJid || '').endsWith('@s.whatsapp.net')
    || String(message.key.remoteJid || '').endsWith('@lid');
}
function help() {
  return [
    '*🤖 NEXUS ASSISTANT*',
    '',
    '› `#chat <mensaje>` — Conversar con Nexus.',
    '› `#on` / `#off` — Activar o desactivar el chatbot automático global.',
    '› `#mute` / `#unmute` — Silenciar o habilitar este chat (solo owner).',
    '› `#estado` — Consultar el estado del bot.',
    '› `#voz on` / `#voz off` — Modo de voz independiente de este chat.',
  ].join('\n');
}

async function handler(message, sock, reply, isGroup, body, owner) {
  const chatId = message.key.remoteJid;
  const senderId = senderIdOf(message);
  const [rawCommand, ...rest] = body.trim().split(/\s+/);
  const cmd = rawCommand.toLowerCase();
  const arg = rest.join(' ').trim();
  const lowerArg = arg.toLowerCase();

  if (cmd === '#on' || cmd === '#off') {
    if (!owner || !privateChat(message)) return reply('⛔ Este comando solo puede ejecutarlo el propietario desde su chat privado.');
    const enabled = cmd === '#on';
    await setChatbotEnabled(enabled);
    // La biografía es informativa; un fallo nunca impide activar/desactivar el chatbot.
    await updateAssistantProfileStatus(sock, enabled, console, true);
    return reply(enabled
      ? '✅ *Chatbot global de Nexus activado.* Responderé automáticamente solo en chats privados que no estén silenciados.'
      : '⏸️ *Chatbot global de Nexus desactivado.* El comando manual #chat sigue disponible.');
  }

  if (cmd === '#mute' || cmd === '#unmute') {
    if (!owner) return reply('⛔ Solo el propietario puede silenciar o habilitar chats.');
    const muted = cmd === '#mute';
    await setChatMuted(chatId, muted);
    return reply(muted ? '🔇 Este chat quedó silenciado para Nexus Assistant.' : '🔊 Este chat volvió a estar habilitado.');
  }

  if (cmd === '#estado') {
    const [enabled, muted] = await Promise.all([
      isChatbotEnabled(), isChatMuted(chatId),
    ]);
    return reply([
      '*📊 ESTADO DE NEXUS ASSISTANT*',
      `› Chatbot global: ${enabled ? 'Activado ✅' : 'Desactivado ⏸️'}`,
      `› Este chat: ${muted ? 'Silenciado 🔇' : 'Habilitado 🔊'}`,
      `› Chat automático: ${muted ? 'Pausado en este chat 🔇' : enabled ? 'Activo en este chat ✅' : 'Inactivo ❌'}`,
    ].join('\n'));
  }

  if (cmd === '#chat' && (!arg || ['ayuda', 'help'].includes(lowerArg))) return reply(help());

  if (cmd === '#chat' && lowerArg === 'reset') return reply('El motor NWA gestiona su contexto; este comando ya no está disponible.');

  const prompt = cmd === '#chat' || cmd === '#ai' ? arg : body.trim();
  if (!prompt) return reply('Escribe tu pregunta después de `#chat`. Usa `#chat ayuda` para ver los comandos.');
  try {
    const answer = await respond(chatId, senderId, message, sock, prompt);
    if (answer) {
      await reply(answer);
      if (!isGroup && privateChat(message)) {
        try { await sendVoiceReply(sock, message, answer); }
        catch (_) { console.warn('[TTS] No se pudo enviar voz; se conservó la respuesta escrita.'); }
      }
    }
  } catch (error) {
    console.error('[AI]', error.message);
    await reply('No pude obtener respuesta de Groq, Pollinations ni OpenRouter. Revisa la configuración de NWA.');
  }
}

module.exports = { command, aliases, handler };
