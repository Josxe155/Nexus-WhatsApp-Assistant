'use strict';

const {
  isChatMuted, setChatMuted, isChatbotEnabled, setChatbotEnabled, getChatbotMode,
} = require('../services/firebase');
const { respond, hasMedia, describeStoredMedia } = require('../services/nwa-chatbot');
const { sendVoiceReply } = require('../services/voice');
const { imageRequest, sendGeneratedImage } = require('../services/image-generation');
const { handleOwnerRequest } = require('../services/owner-messenger');
const { updateAssistantProfileStatus, readAssistantProfileStatus, LABELS } = require('../utils/profileStatus');

const command = '#chat';
const aliases = ['#ai', '#on', '#off', '#mute', '#unmute', '#estado', '#actividad', '#recado', '#quien', '#ayuda', '#resumir', '#explicar', '#traducir', '#corregir', '#medios', '#bio'];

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
    '› `@Nexus <mensaje>` o cita una respuesta de Nexus — Conversación desde tu propio teléfono.',
    '› `#chat <mensaje>` — Conversar con Nexus.',
    '› `#resumir <texto>` / `#explicar <tema>` — Resumen o explicación.',
    '› `#traducir <idioma y texto>` / `#corregir <texto>` — Herramientas de escritura.',
    '› `#on` / `#off` — Solo texto / apagar la IA global.',
    '› `#mute` / `#unmute` — Silenciar o habilitar este chat (solo owner).',
    '› `#estado` — Consultar el estado del bot.',
    '› `#bio` — Comprobar la biografía actual de WhatsApp (solo propietario).',
    '› `#actividad` / `#quien` — Consultar la última actividad o identidad del propietario.',
    '› `#recado <mensaje>` — Enviar un recado al propietario.',
    '› `#medios` — Consultar metadatos de los últimos archivos de este chat.',
    '› “Genera una imagen de…” — Crear una imagen real con lenguaje natural.',
    '› `#voz on` / `#voz off` — Solo voz / volver a solo texto (global; solo owner).',
  ].join('\n');
}

async function handler(message, sock, reply, isGroup, body, owner, batchMessages, showTyping, {manualInvocation=false}={}) {
  if (isGroup || !privateChat(message)) return;
  const chatId = message.key.remoteJid;
  manualInvocation=manualInvocation||/^@nexus(?:[,:]|\s|$)/i.test(body);
  const senderId = message.key.fromMe && sock?.user?.id ? String(sock.user.id).replace(/:\d+@/,'@') : senderIdOf(message);
  const [rawCommand, ...rest] = body.trim().split(/\s+/);
  const cmd = rawCommand.toLowerCase();
  const arg = rest.join(' ').trim();
  const lowerArg = arg.toLowerCase();

  if (cmd === '#on' || cmd === '#off') {
    if (!owner || !privateChat(message)) return reply('⛔ Este comando solo puede ejecutarlo el propietario desde su chat privado.');
    const enabled = cmd === '#on';
    await setChatbotEnabled(enabled);
    console.info('[NWA] Modo global: '+(enabled?'solo texto':'apagado'));
    // La biografía es informativa; un fallo nunca impide activar/desactivar el chatbot.
    await updateAssistantProfileStatus(sock, enabled, console, true);
    return reply(enabled
      ? '✅ *Chatbot global de Nexus activado: solo texto.* Responderé únicamente en chats privados no silenciados, sin audio.'
      : '⏸️ *Chatbot global de Nexus desactivado.* Sin respuestas automáticas. Puedes invocar una consulta puntual con @Nexus. Los stickers y el menú siguen disponibles.');
  }

  if (cmd === '#mute' || cmd === '#unmute') {
    if (!owner) return reply('⛔ Solo el propietario puede silenciar o habilitar chats.');
    const muted = cmd === '#mute';
    await setChatMuted(chatId, muted);
    console.info('[NWA] Chat privado: '+(muted?'silenciado, memoria pausada':'habilitado'));
    return reply(muted ? '🔇 Este chat quedó silenciado para Nexus Assistant. No guardaré nuevos mensajes en la memoria de este chat.' : '🔊 Este chat volvió a estar habilitado. La IA y su memoria dependen del modo global.');
  }

  if (cmd === '#bio') {
    if(!owner)return reply('⛔ Solo el propietario puede consultar la biografía del bot.');
    const expected=await isChatbotEnabled()?LABELS.on:LABELS.off;
    const observed=await readAssistantProfileStatus(sock);
    return reply('🪪 *Biografía Nexus*\nEsperada: '+expected+'\n'+(observed.available?(observed.status===expected?'WhatsApp confirmó que coincide.':observed.status?'WhatsApp devolvió una biografía diferente.':'WhatsApp devolvió una biografía vacía.'):'WhatsApp no devolvió un valor verificable; no puedo confirmar la biografía visible.'));
  }
  if (cmd === '#estado') {
    const [mode, muted] = await Promise.all([
      getChatbotMode(), isChatMuted(chatId),
    ]);
    const enabled = mode !== 'off';
    return reply([
      '*📊 ESTADO DE NEXUS ASSISTANT*',
      `› Chatbot global: ${mode === 'voice' ? 'Solo voz 🔊' : enabled ? 'Solo texto ✅' : 'Desactivado ⏸️'}`,
      `› Este chat: ${muted ? 'Silenciado 🔇' : 'Habilitado 🔊'}`,
      `› Chat automático: ${muted ? 'Pausado en este chat 🔇' : enabled ? 'Activo en este chat ✅' : 'Inactivo ❌'}`,
      `› @Nexus manual: ${muted?'Bloqueado por silencio':'Disponible'}`,
      `› Memoria: ${enabled&&!muted?'Activa':'Pausada'}`,
    ].join('\n'));
  }

  const media = typeof hasMedia === 'function' && (hasMedia(message) || batchMessages?.some(hasMedia));
  if (cmd === '#ayuda') return reply(help());
  if (cmd === '#chat' && (!arg || ['ayuda', 'help'].includes(lowerArg)) && !media) return reply(help());

  if (cmd === '#chat' && lowerArg === 'reset') return reply('El motor NWA gestiona su contexto; este comando ya no está disponible.');

  const tools = {'#resumir':'Resume este texto con sus ideas principales:', '#explicar':'Explica el siguiente tema de forma clara:', '#traducir':'Traduce según el idioma solicitado, o al español si no se especifica:', '#corregir':'Corrige ortografía y redacción sin cambiar el sentido:'};
  let prompt = cmd === '#chat' || cmd === '#ai' ? arg : body.trim().split('\n').map(line=>line.replace(/^@nexus(?:[,:]|\s|$)\s*/i,'')).join('\n').trim();
  if (tools[cmd]) {
    if (!await isChatbotEnabled()) return;
    if (!arg) return reply('Escribe el contenido después de '+cmd+'.');
    prompt = tools[cmd]+'\n'+arg;
  }
  if (!prompt && !media) return manualInvocation?reply('Escribe @Nexus seguido de tu pregunta.'):undefined;
  try {
    if (await isChatMuted(chatId) || (!manualInvocation&&!await isChatbotEnabled())) return;
    const generate = !media ? imageRequest(prompt) : null;
    if (generate) return await sendGeneratedImage(sock,message,generate.prompt,reply,{manualInvocation});
    const ownerAnswer = cmd==='#medios' ? await describeStoredMedia(chatId,senderId) : !media ? await handleOwnerRequest({chatId,senderId,message,sock,text:['#actividad','#quien','#recado'].includes(cmd)?body:prompt,enabled:async()=>(manualInvocation||await isChatbotEnabled())&&!await isChatMuted(chatId)}) : null;
    const answer = ownerAnswer ?? await respond(chatId, senderId, message, sock, prompt, batchMessages,{manualInvocation});
    if (answer) {
      if(manualInvocation){if(!await isChatMuted(chatId))return reply(answer);return;}
      const mode = await getChatbotMode();
      if (mode === 'voice') {
        try {
          if (showTyping && !await showTyping()) return;
          const current = await getChatbotMode();
          if (current === 'text') return reply(answer,{skipTyping:true});
          if (current !== 'voice') return;
          // Solo audio: jamás duplicar el contenido como mensaje de texto.
          await sendVoiceReply(sock,message,answer);
        } catch (_) {
          console.warn('[TTS] No se pudo enviar una respuesta de voz.');
          if (await getChatbotMode()==='voice') await reply('No pude generar la nota de voz. Puedes usar #on para recibir texto.',{skipTyping:true});
        }
      } else if (mode === 'text') await reply(answer);
    }
  } catch (error) {
    console.error('[AI]', error.message);
    if ((manualInvocation||await isChatbotEnabled())&&!await isChatMuted(chatId)) await reply('No pude obtener una respuesta de los proveedores configurados. Revisa la configuración de NWA.');
  }
}

module.exports = { command, aliases, handler };
