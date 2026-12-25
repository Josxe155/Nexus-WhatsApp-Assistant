'use strict';

const {
  isChatMuted, isManualInvocationPaused, setChatMuted, isPrivacyOptOut, setChatPrivacy, isChatbotEnabled, setChatbotEnabled, getChatbotMode,
} = require('../services/firebase');
const {isNexusMention,stripNexusMention}=require('../services/invocation');
const {classifyCallPolicy,classifyMessagePolicy}=require('../services/call-policy');
const { respond, hasMedia, describeStoredMedia } = require('../services/nwa-chatbot');
const { sendVoiceReply } = require('../services/voice');
const { isReminderRequest }=require('../services/reminders');
const { parseContactIntent,handleContactApproval,requestContactFromPeer,handleCountryCorrection }=require('../services/contact-approval');
const { parseAction,executeAction,maybeReact }=require('../services/chat-actions');
const { parseWebSearch,buscarWeb }=require('../services/web-search');
const { snapshot:healthSnapshot }=require('../services/health');
const { cleanName }=require('../services/contact-names');
const { handleOwnerRequest,recognizeOwnerRequest } = require('../services/owner-messenger');
const { updateAssistantProfileStatus, readAssistantProfileStatus, LABELS } = require('../utils/profileStatus');

const command = '#chat';
const aliases = ['#ai', '#on', '#off', '#mute', '#unmute', '#estado', '#actividad', '#recado', '#quien', '#ayuda', '#help', '#resumir', '#explicar', '#traducir', '#corregir', '#medios', '#bio', '#diagnostico', '#privacidad', '#perfil', '#verificarowner'];

function senderIdOf(message) {
  return String(message.key.participant || message.key.remoteJid || '').replace(/:\d+@/, '@');
}
function privateChat(message) {
  return String(message.key.remoteJid || '').endsWith('@s.whatsapp.net')
    || String(message.key.remoteJid || '').endsWith('@lid');
}
function stickerHelpRequested(text){
 const normalized=String(text||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
 return /(?:^|\b)(?:crea(?:r|me|s)?|crees|crear(?:me)?|haz(?:me)?|hagas|hacer(?:me)?|haces|gener(?:a|ar|es)|convierte|convertir)\b[^\n]{0,70}\b(?:sticker(?:s)?|pegatina(?:s)?)\b/.test(normalized)&&!/\b(?:no|nunca)\s+(?:crea|quiero|hagas|haz|generes)\b/.test(normalized);
}
const stickerHelp='Para crear stickers usa los comandos del menú:\n• *#s*: envíalo junto a una imagen o video, o cita el archivo.\n• *#s+a*: envíalo junto a un video con sonido para un sticker animado con audio.\n• *#menu*: consulta los comandos de stickers.\nLa creación de stickers es independiente de la IA.';
function help(owner=false) {
  const lines=[
    '╭─「 *NEXUS ASSISTANT* 」',
    '╰─ _Ayuda del chatbot_',
    '',
    '*CONVERSACIÓN Y HERRAMIENTAS*',
    '› *@Nexus <mensaje>* — Consulta puntual incluso con respuestas automáticas apagadas o silenciadas; respeta privacidad y antispam.',
    '› *#chat <mensaje>* / *#ai <mensaje>* — Conversar con Nexus.',
    '› *#resumir* / *#explicar* — Resumir o explicar un texto.',
    '› *#traducir* / *#corregir* — Traducir o corregir un texto.',
    '› *#medios* — Consultar metadatos de medios recientes de este chat.',
    '› *#estado* — Estado del chatbot, silencio y memoria de este chat.',
    '› *#voz* / *#tts* — Consultar el modo de respuesta.',
    '› *#privacidad off/on* — Pausar o reanudar la IA y memoria de este chat.',
    '› *#actividad* / *#quien* — Última actividad e identidad del propietario.',
    '› *#verificarowner* — Verificar si eres el propietario.',
    '› *#recado <mensaje>* — Dejar un recado al propietario.',
    '› *#help* / *#ayuda* — Ver esta ayuda.',
    '',
    '*UTILIDADES POR TEXTO NATURAL*',
    '› «Recuérdame…» — Programar recordatorios.',
    '› «Crea una encuesta…» — Crear una encuesta.',
    '› «Busca en internet…» — Consultar fuentes públicas.',
    '› Cita un mensaje y escribe «reacciona con 👍».',
    '› «Pásame el contacto de…» — Solicitar autorización al propietario.',
    '› Envía una imagen, video o documento para analizarlo.',
  ];
  if(owner)lines.push(
    '',
    '*ADMINISTRACIÓN · SOLO PROPIETARIO*',
    '› *#on* / *#off* — Solo texto / apagar respuestas automáticas.',
    '› *#voz on* / *#voz off* — Solo audio / volver a texto.',
    '› *#mute* / *#unmute* — Silenciar o reactivar el chat.',
    '› *#diagnostico* / *#perfil* / *#bio* — Salud, perfil y biografía.',
    '› *#grupos on/off* / *#privado on/off* / *#limite on/off* — Accesos y límites.',
    '› *#listagrupos* / *#permitir* / *#quitar* — Administrar acceso a grupos (sin IA).',
    '› *#registro* — Vincular tu grupo administrativo exclusivo.',
    '› *#ayudaregistro* / *#etiqueta* — Ayuda del registro y etiquetas privadas.',
    '› *#conversaciones* — Tus chats más frecuentes; solo en el registro privado.',
    '› *#juego on/off* / *#llamadas* — Control de llamadas entrantes en el registro.',
    '› «@Nexus activa/desactiva el rechazo de llamadas» — Control natural de llamadas.',
    '› «@Nexus silencia/reactiva los mensajes» — Control natural de respuestas automáticas.',
    '› «@Nexus silencia/reactiva este chat» — Solo en el chat privado correspondiente.',
    '› Solicita el envío de un contacto y confirma citando el aviso en el registro.',
    '› Cita una respuesta propia de Nexus y solicita retirarla o editarla.',
    '› Cita una ubicación estática y pide consultarla.'
  );
  return lines.join('\n');
}

async function handler(message, sock, reply, isGroup, body, owner, batchMessages, showTyping, {manualInvocation=false,mentionInvocation=false,selfChat=false,liveAction=true,reminderService,canRecall=()=>false,registerSent=()=>{},notifyOwner=async()=>false,onTolerance=async()=>{},resolveOwnerDestination=null,lookupSavedName=()=>null,readSyncedContext=()=>[]}={}) {
  if (isGroup || !privateChat(message)) return;
  const chatId = message.key.remoteJid;
  mentionInvocation=mentionInvocation||isNexusMention(body);
  manualInvocation=manualInvocation||mentionInvocation;
  const blocked=()=>mentionInvocation&&typeof isManualInvocationPaused==='function'?isManualInvocationPaused(chatId):isChatMuted(chatId);
  const senderId = message.key.fromMe && sock?.user?.id ? String(sock.user.id).replace(/:\d+@/,'@') : senderIdOf(message);
  const [rawCommand, ...rest] = body.trim().split(/\s+/);
  const cmd = rawCommand.toLowerCase();
  const arg = rest.join(' ').trim();
  const lowerArg = arg.toLowerCase();
  if(!message.key.fromMe&&isNexusMention(body)&&(classifyCallPolicy(body)||classifyMessagePolicy(body))){
    if(await blocked())return;
    return reply('Solo el propietario puede cambiar los controles de llamadas o respuestas automáticas de Nexus. Si quieres pausar la IA de tu propio chat, usa #privacidad off.');
  }

  if (!liveAction&&['#on','#off','#mute','#unmute','#privacidad'].includes(cmd))return;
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
    if(muted&&[chatId,message.key.remoteJidAlt].some(jid=>require('../services/call-policy').isExemptContact(jid)))return reply('Este contacto tiene una excepción privada de silencio configurada por el propietario.');
    if(await setChatMuted(chatId, muted)===false)return reply('Este contacto tiene una excepción privada de silencio configurada por el propietario.');
    console.info('[NWA] Chat privado: '+(muted?'silenciado, memoria pausada':'habilitado'));
    return reply(muted ? '🔇 Este chat quedó silenciado para Nexus Assistant. No guardaré nuevos mensajes en la memoria de este chat.' : '🔊 Silencio del propietario retirado. La IA y su memoria dependen del modo global y de la privacidad elegida por el usuario.');
  }

  if(cmd==='#privacidad'){
    if(['on','off'].includes(lowerArg)){
      await setChatPrivacy(chatId,lowerArg==='off');
      return reply(lowerArg==='off'?'Privacidad activada: Nexus no responderá ni guardará nuevos mensajes de este chat. El historial anterior no se elimina.':'Quité tu pausa de privacidad. Si el propietario mantiene el silencio, el chat seguirá silenciado.');
    }
    return reply('Privacidad de este chat: '+(await isPrivacyOptOut(chatId)?'Pausado':'Habilitado')+'. Usa #privacidad off para pausar la IA y la memoria, o #privacidad on para quitar tu pausa. El historial anterior no se elimina.');
  }
  if(cmd==='#diagnostico'){
    if(!owner)return reply('Solo el propietario puede consultar el diagnóstico.');
    const h=healthSnapshot(),mode=await getChatbotMode();
    return reply('🩺 Diagnóstico Nexus\nWhatsApp: '+(h.connected?'conectado':'desconectado')+'\nModo: '+mode+'\nTiempo activo: '+Math.floor(h.uptimeSeconds/60)+' min\nMemoria RSS: '+h.memoryMiB+' MiB\nÚltimo heartbeat Firebase: '+(h.lastWrite?new Date(h.lastWrite).toLocaleString('es-EC',{timeZone:'America/Guayaquil'}):'sin confirmación')+(h.lastError?' (último intento falló)':''));
  }
  if(cmd==='#verificarowner')return reply(recognizeOwnerRequest?.('#verificarowner',message,sock)||'No puedo comprobar la identidad en este momento.');
  if(cmd==='#perfil'){
    if(!owner||!selfChat)return reply('Consulta el perfil únicamente desde tu chat personal de WhatsApp.');
    const observed=await readAssistantProfileStatus(sock);
    return reply('Perfil Nexus vinculado\nNombre visible: '+String(sock?.user?.name||'No disponible').slice(0,100)+'\nBiografía: '+(observed.available?(observed.status||'vacía'):'No verificable')+'\nNo se consultaron contactos ni otros perfiles.');
  }
  if (cmd === '#bio') {
    if(!owner)return reply('⛔ Solo el propietario puede consultar la biografía del bot.');
    const expected=await isChatbotEnabled()?LABELS.on:LABELS.off;
    const observed=await readAssistantProfileStatus(sock);
    return reply('🪪 *Biografía Nexus*\nEsperada: '+expected+'\n'+(observed.available?(observed.status===expected?'WhatsApp confirmó que coincide.':observed.status?'WhatsApp devolvió una biografía diferente.':'WhatsApp devolvió una biografía vacía.'):'WhatsApp no devolvió un valor verificable; no puedo confirmar la biografía visible.'));
  }
  if (cmd === '#estado') {
    const [mode, muted, manualBlocked] = await Promise.all([
      getChatbotMode(), isChatMuted(chatId), typeof isManualInvocationPaused==='function'?isManualInvocationPaused(chatId):isChatMuted(chatId),
    ]);
    const enabled = mode !== 'off';
    return reply([
      '*📊 ESTADO DE NEXUS ASSISTANT*',
      `› Chatbot global: ${mode === 'voice' ? 'Solo voz 🔊' : enabled ? 'Solo texto ✅' : 'Desactivado ⏸️'}`,
      `› Este chat: ${muted ? 'Silenciado 🔇' : 'Habilitado 🔊'}`,
      `› Chat automático: ${muted ? 'Pausado en este chat 🔇' : enabled ? 'Activo en este chat ✅' : 'Inactivo ❌'}`,
      `› @Nexus manual: ${manualBlocked?'Pausado por privacidad o antispam':'Disponible incluso con #mute'}`,
      `› Memoria: ${enabled&&!muted?'Activa':'Pausada'}`,
    ].join('\n'));
  }

  const media = typeof hasMedia === 'function' && (hasMedia(message) || batchMessages?.some(hasMedia));
  if (cmd === '#ayuda' || cmd === '#help') return reply(help(owner));
  if (['#chat','#ai'].includes(cmd) && (!arg || ['ayuda', 'help'].includes(lowerArg)) && !media) return reply(help(owner));

  if (cmd === '#chat' && lowerArg === 'reset') return reply('El motor NWA gestiona su contexto; este comando ya no está disponible.');

  const tools = {'#resumir':'Resume este texto con sus ideas principales:', '#explicar':'Explica el siguiente tema de forma clara:', '#traducir':'Traduce según el idioma solicitado, o al español si no se especifica:', '#corregir':'Corrige ortografía y redacción sin cambiar el sentido:'};
  let prompt = cmd === '#chat' || cmd === '#ai' ? arg : body.trim().split('\n').map(stripNexusMention).join('\n').trim();
  if (tools[cmd]) {
    if (!await isChatbotEnabled()) return;
    if (!arg) return reply('Escribe el contenido después de '+cmd+'.');
    prompt = tools[cmd]+'\n'+arg;
  }
  if (!prompt && !media) return manualInvocation&&!await blocked()?reply('Aquí estoy. ¿En qué te ayudo?'):undefined;
  try {
    if (await blocked() || (!manualInvocation&&!await isChatbotEnabled())) return;
    const enabled=async()=>(manualInvocation||await isChatbotEnabled())&&!await blocked();
    if(!liveAction&&(parseContactIntent(prompt)||isReminderRequest(prompt)||parseAction(prompt)))return;
    if(liveAction&&message.key.fromMe&&await handleContactApproval({message,text:prompt,sock,chatId,owner,reply,registerSent,canSend:async jid=>!await isChatMuted(jid)}))return;
    if(stickerHelpRequested(prompt))return reply(stickerHelp);
    if(/\b(?:crea(?:r|me|s)?|crees|haz(?:me)?|hagas|hacer(?:me)?|genera(?:r|s|me)?|generes|realiza(?:r|s)?|realices|dibuja(?:r|me)?|edita(?:r)?|modifica(?:r)?)\b[^\n]{0,60}\b(?:imagen(?:es)?|foto(?:s)?|dibujo(?:s)?|ilustraci[oó]n)\b/iu.test(prompt))return reply('No puedo crear ni editar imágenes. Sí puedo analizar las imágenes que me envíes.');
    if(liveAction&&typeof handleCountryCorrection==='function'&&await handleCountryCorrection({message,text:prompt,chatId,sock,resolveOwnerDestination,registerSent,reply,canRecall,enabled}))return;
    const action=parseAction(prompt);
    if(action){
      if(!liveAction)return;
      if(['contact-request','contact-request-followup'].includes(action.type)&&typeof requestContactFromPeer==='function'&&await requestContactFromPeer({action,chatId,message,sock,resolveOwnerDestination,registerSent,reply,enabled}))return;
      return await executeAction({action,chatId,message,sock,owner,canRecall,enabled,reply,registerSent,notifyOwner});
    }
    if(reminderService&&liveAction&&(!message.key.fromMe||selfChat)){
      const reminder=await reminderService.handle({chatId,text:prompt,messageId:message.key.id});
      if(reminder){if(reminder.text&&await enabled())return reply(reminder.text);return;}
    }
    const search=parseWebSearch(prompt);
    if(search){
      const answer=await buscarWeb({chatId,...search});
      if(!await enabled())return;
      if(manualInvocation||await getChatbotMode()==='text')return reply(answer);
      if(showTyping&&!await showTyping())return;
      await sendVoiceReply(sock,message,answer,{onSent:registerSent});
      return;
    }
    const speakerName=cleanName(message.key.fromMe?sock?.user?.name:lookupSavedName(senderId,message.key.remoteJidAlt,message.key.participantAlt,message.key.senderPn)||message.pushName);
    const identity=recognizeOwnerRequest?.(cmd==='#quien'?body:prompt,message,sock,speakerName);
    const ownerAnswer = identity ?? (cmd==='#medios' ? await describeStoredMedia(chatId,senderId) : !media ? await handleOwnerRequest({chatId,senderId,message,sock,text:['#actividad','#quien','#recado'].includes(cmd)?body:prompt,enabled:async()=>(manualInvocation||await isChatbotEnabled())&&!await blocked(),onSent:registerSent,resolveOwnerDestination,allowRelay:liveAction,lookupSavedName}) : null);
    const answer = ownerAnswer ?? await respond(chatId, senderId, message, sock, prompt, batchMessages,{manualInvocation,mentionInvocation,liveAction,onTolerance,ownerVerified:!!message.key.fromMe&&!!sock?.user?.id,speakerName,readSyncedContext});
    if (answer) {
      if(manualInvocation){if(!await blocked())return reply(answer);return;}
      const mode = await getChatbotMode();
      if (mode === 'voice') {
        try {
          if (showTyping && !await showTyping()) return;
          const current = await getChatbotMode();
          if (current === 'text') return reply(answer,{skipTyping:true});
          if (current !== 'voice') return;
          // Solo audio: jamás duplicar el contenido como mensaje de texto.
          await sendVoiceReply(sock,message,answer,{onSent:registerSent});
        } catch (_) {
          console.warn('[TTS] No se pudo enviar una respuesta de voz.');
          if (await getChatbotMode()==='voice') await reply('No pude confirmar la entrega completa del audio. No lo repetiré automáticamente.',{skipTyping:true});
        }
      } else if (mode === 'text') { const sent=await reply(answer); if(liveAction&&sent?.key?.id)await maybeReact({chatId,message,sock,text:prompt,enabled}); }
    }
  } catch (error) {
    console.error('[NWA] Proveedor o servicio no disponible'+(Number.isInteger(error?.response?.status)?' (HTTP '+error.response.status+')':'')+'.');
    if ((manualInvocation||await isChatbotEnabled())&&!await blocked()) await reply('No pude obtener una respuesta de los proveedores configurados. Revisa la configuración de NWA.');
  }
}

module.exports = { command, aliases, handler, stickerHelpRequested };

