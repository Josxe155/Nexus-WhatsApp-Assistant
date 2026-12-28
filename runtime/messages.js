'use strict';

const logger = require('../utils/logger');
const { getMessageContent, sendReaction, formatNexusActivation } = require('../utils/common');
const { checkRateLimit, shouldNotifyLimit, rateLimitMessage, HEAVY_COMMANDS, STICKER_COMMANDS } = require('../utils/rateLimit');
const { isOwnerMessage } = require('../config/owner');
const { isChatAllowed, getSetting } = require('../config/settings');
const assistantPlugin = require('../plugins/assistant');
const { observeOwner, isOwnerIdentityRequest } = require('../services/owner-messenger');
const { classifyOwnerStats, ownerConversationEvent } = require('../services/owner-conversations');
const { classifyCallPolicy, classifyMessagePolicy, mappedNumber } = require('../services/call-policy');
const { isNexusMention } = require('../services/invocation');
const { toleranceNotice } = require('../services/tolerance');
const { parseContactIntent, isContactConfirmation } = require('../services/contact-approval');
const { parseAction } = require('../services/chat-actions');
const { parseWebSearch } = require('../services/web-search');
const { isReminderRequest } = require('../services/reminders');
const { cleanOutput, formatWhatsAppText } = require('../services/own-message-audit');
const { hasMedia: hasAssistantMedia } = require('../services/nwa-chatbot');
const { isChatMuted, isManualInvocationPaused, isChatbotEnabled, recordOwnerConversation, pauseSpamChats, getMutedChatEntries } = require('../services/firebase');
const { activationWithMuted, muteContact } = require('../services/muted-contacts');
const { findLink } = require('../utils/linkMedia');
const { sendAssistantMessage } = require('../utils/sendLimiter');
const { runWithPriority } = require('../utils/ffmpegQueue');

module.exports = function createMessages({
  state, adminGroup, callPolicy, reminderService, resolveOwnerDestination, sendOwnerNotice, notifyOwner,
  ownAudit, spamProtection, rememberAssistantReply, rememberSent, canRecallStored, canRecall,
  sentIds, isNexusQuote, withConnectedSocket, firstTime, applyMessagePolicy, handleAdminGroup
}) {
  const commands = new Map();
  for (const name of ['stickers', 'stickeraudio', 'reaccion', 'toimg', 'tomp4', 'cmp3', 'namesticker', 'recortar', 'owner', 'menu', 'voice']) {
    const plugin = require(`../plugins/${name}`);
    for (const c of [plugin.command, ...(plugin.aliases || [])]) commands.set(c, plugin);
  }
  for (const c of [assistantPlugin.command, ...(assistantPlugin.aliases || [])]) commands.set(c, assistantPlugin);

  // Ventana móvil: esperar dos segundos sin nuevos mensajes, máximo ocho por tanda.
  function collectAssistantBatch(session, key, message, body, explicit=false,live=false) {
    let batch=session.assistantBatches.get(key);
    const isFirst=!batch;
    if(!batch){
      batch={entries:[],started:Date.now(),generation:0,timer:null};
      batch.promise=new Promise(resolve=>{batch.resolve=resolve;});
      session.assistantBatches.set(key,batch);
    }
    batch.entries.push({message,body,explicit,live});
    if(batch.timer)clearTimeout(batch.timer);
    const generation=++batch.generation;
    const delay=Math.max(0,Math.min(2000,8000-(Date.now()-batch.started)));
    batch.timer=setTimeout(()=>{
      if(batch.generation!==generation||session.assistantBatches.get(key)!==batch)return;
      session.assistantBatches.delete(key);
      batch.resolve(batch.entries);
    },delay);
    return isFirst?batch.promise:null;
  }

  const COOLDOWN_RETRIES = 15;
  const WAIT_REASONS = new Set(['cooldown', 'heavyCooldown']);

  function limitId(key, senderId) {
    const phone = [key?.participantAlt, key?.remoteJidAlt, key?.senderPn, senderId]
      .find((jid) => typeof jid === 'string' && jid.endsWith('@s.whatsapp.net'));
    return (phone || senderId).replace(/:\d+@/, '@');
  }

  function stickerCreatorId(key, senderId) {
    if (key.fromMe) return 'linked-account';
    const jid = limitId(key, senderId);
    const phone = jid.endsWith('@lid') && mappedNumber(jid);
    return phone ? phone + '@s.whatsapp.net' : jid;
  }

  async function handleMessage(message, session, live = false, countRecent = false) {
    if (!message?.message) return;
    const fromMe = !!message.key.fromMe;
    if (fromMe && sentIds.has(message.key.id)) return;
    const chatId = message.key.remoteJid;
    if (!chatId || chatId === 'status@broadcast' || chatId.endsWith('@newsletter')) return;

    let body = getMessageContent(message);
    const cmd = body ? body.split(/\s+/, 1)[0].toLowerCase() : '';
    const commandPlugin = commands.get(cmd);
    const stickerCommand = commandPlugin && commandPlugin !== assistantPlugin && commandPlugin.command !== '#voz';
    // Una respuesta propia nunca reentra como consulta aunque Baileys entregue el eco antes del ACK.
    if(fromMe && /^\*Nexus\*(?:\s|$)/.test(body))return;
    if ((live||countRecent) && fromMe && chatId !== 'status@broadcast' && !chatId.endsWith('@g.us')) {
      // El registro de actividad nunca debe retrasar la llegada a la cola de IA.
      if(live)void observeOwner(message).catch(()=>logger.warn('No se pudo guardar la última actividad del propietario.'));
      // Estadística explícitamente solicitada por el dueño. Nunca se usa para responder a terceros.
      if(session===state.session&&session.connected&&getSetting('private')!==false){
        const event=ownerConversationEvent(message,session.sock,{body,media:hasAssistantMedia(message),quotedBot:isNexusQuote(message,session.sock,chatId)});
        if(event&&typeof recordOwnerConversation==='function'){
          session.statsQueue=session.statsQueue.catch(()=>{}).then(async()=>{
            if(session!==state.session||!session.connected||sentIds.has(message.key.id)||await canRecallStored(chatId,message.key.id))return;
            await recordOwnerConversation(event);
          }).catch(()=>logger.warn('[Estadísticas] No se pudo registrar una interacción.'));
        }
      }
    }
    if(live&&!fromMe&&!stickerCommand&&session===state.session&&session.connected&&!chatId.endsWith('@g.us')&&typeof pauseSpamChats==='function'){
      const hit=spamProtection.observe(message,{body,media:hasAssistantMedia(message)});
      if(hit){
        try{
          if(await pauseSpamChats(hit.ids,hit.until)){
            logger.warn('[Protección] Chat privado pausado temporalmente por '+hit.reason+'.');
            if(await adminGroup.destination(session.sock)){
              const notice=await adminGroup.send(session.sock,{text:'🛡️ *Nexus* Pausa automática del chatbot por '+hit.reason+' en '+chatId+' durante 10 minutos. Sin bloquear la cuenta ni borrar mensajes.'});
              rememberAssistantReply(notice.key.remoteJid,notice.key.id,'text');
            }
            return;
          }
        }catch{logger.warn('[Protección] No se confirmó la pausa por spam.');}
      }
    }
    const requestedCallMode=classifyCallPolicy(body),requestedMessageMode=classifyMessagePolicy(body);
    const explicitCall=!!requestedCallMode&&(isNexusMention(body)||/^#(?:llamadas|juego)(?:\s|$)/i.test(body));
    const explicitMessage=!!requestedMessageMode&&isNexusMention(body);
    if(fromMe&&/^\d+(?::\d+)?@(?:s\.whatsapp\.net|lid)$/.test(chatId)&&(explicitCall||explicitMessage)){
      // Los eventos antiguos no accionan ni caen al modelo conversacional.
      if(!(live||(countRecent&&isRecent(message,Math.floor(Date.now()/1000)-30)))||!session.sock?.user?.id||session!==state.session||!session.connected)return;
      if(!firstTime(message,session.handledIds))return;
      const operation=session.adminQueue.catch(()=>{}).then(async()=>{
        if(session!==state.session||!session.connected)return;
        const dest=await adminGroup.destination(session.sock);if(!dest)return;
        const text=explicitCall?await callPolicy.command(requestedCallMode):await applyMessagePolicy(requestedMessageMode,session.sock,message,{contacts:session.contactNames});
        const sent=await adminGroup.send(session.sock,{text:formatWhatsAppText('*Nexus* '+text)},dest);
        rememberAssistantReply(dest,sent.key.id,'text');
      }).catch(()=>logger.warn('[Controles] No se confirmó el cambio de modo.'));
      session.adminQueue=operation;await operation;return;
    }
    if (!body && !hasAssistantMedia(message)) return;
    if(!chatId.endsWith('@g.us')&&classifyOwnerStats(body)){
      // El registro exclusivo es la única interfaz para estos datos. No consultar ni enviar en privados.
      return;
    }
    const isGroup = chatId.endsWith('@g.us');
    const senderId = (message.key.participant || chatId).replace(/:\d+@/, '@');
    const owner = fromMe || isOwnerMessage(message.key, senderId);
    const assistantOwner=fromMe&&!!session.sock?.user?.id;
    let plugin = commandPlugin;

    // Única excepción: administración del grupo de una sola persona, sin IA ni memoria.
    if (isGroup && fromMe && await handleAdminGroup(message,session,body,live,plugin)) return;
    // En grupos, solo comandos explícitos de menú y creación de stickers.
    if (isGroup && (!plugin || plugin === assistantPlugin || !['#menu', '#comandos', '#s', '#sticker', '#stiker', '#s+a'].includes(cmd))) return;

    // El modo automático es global; #mute/#unmute permiten excluir un chat concreto.
    const selfChat = [session.sock?.user?.id,session.sock?.user?.lid].filter(Boolean).map(j=>j.replace(/:\d+@/,'@')).includes(chatId.replace(/:\d+@/, '@'));
    const selfAction=parseAction(body);
    const identityAsk=typeof isOwnerIdentityRequest==='function'&&isOwnerIdentityRequest(body);
    if(fromMe&&selfChat&&(['#estado','#diagnostico','#perfil','#bio','#on','#off','#voz','#tts'].includes(cmd)||isReminderRequest(body)||parseContactIntent(body)||(selfAction&&!['recall','edit','reaction'].includes(selfAction.type)))) {
      try{if(await adminGroup.configured())return;}catch{return;}
    }
    const contactConfirm=isContactConfirmation({message,text:body,sock:session.sock,chatId});
    const contactRequest=fromMe&&selfChat&&!!parseContactIntent(body);
    const ownerManualAction=assistantOwner&&['recall','edit','reaction'].includes(selfAction?.type)&&(selfChat||isNexusQuote(message,session.sock,chatId));
    let mentionInvocation=!isGroup&&isNexusMention(body);
    let manualInvocation = !isGroup && (ownerManualAction||mentionInvocation||contactConfirm||contactRequest||(selfChat&&assistantOwner&&identityAsk));
    const ownerInvocation = fromMe && !isGroup && (contactConfirm||contactRequest||(selfChat&&identityAsk)||(selfChat && (!!parseAction(body)||!!parseWebSearch(body)||isReminderRequest(body))) || mentionInvocation || isNexusQuote(message,session.sock,chatId));
    // Encolar antes de las consultas de red, para preservar la hora real de llegada.
    if (!plugin && !body.startsWith('#') && (!fromMe || ownerInvocation)) plugin=assistantPlugin;
    if (!plugin || !firstTime(message, session.handledIds,plugin===assistantPlugin?limitId(message.key,senderId):undefined)) return;

    const automaticAssistant = plugin === assistantPlugin && !body.startsWith('#') && (!fromMe || ownerInvocation);
    const commandLog = plugin === assistantPlugin && !body.startsWith('#')
      ? '[NWA] Mensaje privado'
      : '[Comando] ' + (plugin.command || 'plugin');
    // Los controles de silencio de la IA no desactivan stickers ni menú.
    const chatbot = plugin === assistantPlugin || plugin.command === '#voz';
    const chatbotControl = chatbot && (['#on', '#off', '#mute', '#unmute'].includes(cmd) ||
      (plugin.command === '#voz' && body.trim().split(/\s+/).length > 1));
    const failureReaction = chatbotControl ? '❌' : '⚠️';
    if (chatbot && !owner && getSetting('private') === false && !chatbotControl) return;
    if (!chatbotControl && ((!automaticAssistant&&plugin===assistantPlugin) || plugin.command === '#voz')) {
      try {
        const muted = await isChatMuted(chatId);
        if (muted && cmd!=='#privacidad' && !(owner && ['#estado', '#bio', '#voz', '#tts', '#diagnostico', '#perfil'].includes(cmd))) {
          return;
        }
      } catch (error) {
        logger.error('[Firebase] No se pudo verificar el estado persistente.');
        if (live && commands.has(cmd)) await sendReaction(session.sock, message, failureReaction);
        return;
      }
    }
    if (plugin.ownerOnly && (!owner || !live)) return;
    const creator = !chatbot && !plugin.ownerOnly;
    if (creator && (isGroup || !owner) && !isChatAllowed(isGroup, chatId)) return;

    // No se descarta el primer mensaje. Se agrupan los mensajes privados normales.
    let assistantMessages;
    let liveAction=live;
    if (automaticAssistant) {
      const canonical = limitId(message.key,senderId);
      const pending = collectAssistantBatch(session, `${canonical}:${fromMe?'self':'peer'}`, message, body, manualInvocation,live);
      if (!pending) return;
      let batch = await pending;
      manualInvocation=batch.some(item=>item.explicit);
      mentionInvocation=batch.some(item=>isNexusMention(item.body));
      if(session !== state.session)return;
      const blocked=mentionInvocation&&typeof isManualInvocationPaused==='function'?await isManualInvocationPaused(chatId):await isChatMuted(chatId);
      if(blocked)return;
      const globalEnabled=await isChatbotEnabled();
      if(!globalEnabled){
        if(!manualInvocation)return;
        // Con el modo apagado solo manda a la IA las invocaciones explícitas.
        batch=batch.filter(item=>item.explicit);
      }
      if(!batch.length)return;
      assistantMessages = batch.map(item=>item.message);
      message = batch.at(-1).message;
      liveAction=batch.every(item=>item.live);
      body = batch.map(item=>item.body).filter(Boolean).join('\n');
      logger.info(`[NWA] Lote privado: ${batch.length} mensaje(s), una respuesta.`);
    }

    const onTolerance=async event=>{
      if(!liveAction||session!==state.session||!session.connected||!event?.milestones?.length)return;
      const dest=await adminGroup.destination(session.sock);
      if(!dest)return;
      const label=session.contactNames.lookup(event.chatId,message.key.remoteJidAlt,message.key.senderPn)||event.name;
      const text=toleranceNotice({...event,name:label});
      if(!text)return;
      const sent=await adminGroup.send(session.sock,{text},dest);
      rememberAssistantReply(dest,sent.key.id,'text');
    };
    const showAssistantTyping = async () => {
      const showTyping = !body.startsWith('#') || /^#(chat|ai)\s+/i.test(body);
      if (!showTyping) return true;
      try { await session.sock.sendPresenceUpdate?.('composing', chatId); } catch {}
      await new Promise(resolve => setTimeout(resolve, 3000));
      try { await session.sock.sendPresenceUpdate?.('paused', chatId); } catch {}
      return session === state.session && (manualInvocation || await isChatbotEnabled()) && !(mentionInvocation&&typeof isManualInvocationPaused==='function'?await isManualInvocationPaused(chatId):await isChatMuted(chatId));
    };
    const explicitCommand = live && commands.has(cmd);
    let commandFailed = false;
    const reply = async (txt, {skipTyping=false, failed=false, informational=false} = {}) => {
      if (failed) commandFailed = true;
      try {
        const content = { text: plugin.command==='#menu'?txt:plugin===assistantPlugin?formatWhatsAppText(cleanOutput(`*Nexus* ${txt}`)):`*Nexus* ${txt}` };
        if (plugin === assistantPlugin) {
          if (!skipTyping && !await showAssistantTyping()) return;
          const sent = await sendAssistantMessage(session.sock, chatId, content, { quoted: message });
          rememberSent(sent?.key?.id);
          rememberAssistantReply(chatId,sent?.key?.id);
          if(sent?.key?.id)void ownAudit({sock:session.sock,chatId,sent,sourceId:message.key.id,expected:content.text,canRecall,logger});
          return sent;
        }
        return await session.sock.sendMessage(chatId, content, { quoted: message });
      } catch (err) {
        if (!informational) commandFailed = true;
        logger.error('Error enviando respuesta.');
      }
    };

    const activateReply = async (mode, options) => {
      const complete = () => activationWithMuted(mode, getMutedChatEntries, session.contactNames);
      if (selfChat) return reply(await complete(), options);
      const sock = session.sock;
      // Desde otro privado la confirmación con nombres se entrega solo al dueño.
      const destination = await resolveOwnerDestination(sock);
      let configuredGroup = null;
      try { configuredGroup = await adminGroup.configured(); } catch { return reply(formatNexusActivation(mode), options); }
      if (configuredGroup && configuredGroup !== destination) return reply(formatNexusActivation(mode), options);
      const ownerJid = [sock.user?.id, sock.user?.lid].map(id => String(id || '').replace(/:\d+@/, '@'))
        .find(id => /^\d+@(?:s\.whatsapp\.net|lid)$/.test(id));
      if (destination || ownerJid) {
        const text = formatWhatsAppText(cleanOutput('*Nexus* ' + await complete()));
        if (session !== state.session || !session.connected || sock !== session.sock) return;
        try {
          const sent = destination
            ? await adminGroup.send(sock, { text }, destination)
            : await sendAssistantMessage(sock, ownerJid, { text });
          if (sent?.key?.id) {
            rememberSent(sent.key.id);
            rememberAssistantReply(destination || ownerJid, sent.key.id);
            return sent;
          }
        } catch {
          logger.warn('[NWA] No se pudo enviar la confirmación privada de activación.');
        }
      }
      return reply(formatNexusActivation(mode), options);
    };

    // El chatbot tiene su propio flujo y no comparte esperas ni límites de stickers.
    let finishSticker;
    if (creator) {
      // En mensajes propios remoteJid identifica al destinatario, no al creador.
      const creatorId = stickerCreatorId(message.key, senderId);
      const checkLimit = () => checkRateLimit(creatorId, {
        chatId,
        isGroup,
        heavy: HEAVY_COMMANDS.has(cmd) || (STICKER_COMMANDS.has(cmd) && !!findLink(body)),
        sticker: STICKER_COMMANDS.has(cmd), reserve: true,
        exempt: owner && !STICKER_COMMANDS.has(cmd),
        full: getSetting('rateLimit') !== false,
      });
      let limit = checkLimit();
      for (let i = 0; i < COOLDOWN_RETRIES && limit.limited && WAIT_REASONS.has(limit.reason); i++) {
        await new Promise((r) => setTimeout(r, limit.remaining * 1000));
        if (session !== state.session || ((isGroup || !owner) && !isChatAllowed(isGroup, chatId))) return;
        limit = checkLimit();
      }
      finishSticker = limit.finish;
      if (limit.limited) {
        logger.info(commandLog);
        if (shouldNotifyLimit(limit)) {
          await reply(rateLimitMessage(limit));
          if (explicitCommand) await sendReaction(session.sock, message, '⚠️');
        }
        return;
      }
    }

    const started = Date.now();
    let result = 'completado';
    let delivered = false;

    try {
      const run = () => withConnectedSocket(session, sock => plugin.handler(message, sock, reply, isGroup, body, (plugin===assistantPlugin||plugin.command==='#voz')?assistantOwner:owner, assistantMessages, showAssistantTyping, {manualInvocation,mentionInvocation,selfChat,liveAction,reminderService,canRecall:canRecallStored,registerSent:rememberAssistantReply,notifyOwner,onTolerance,resolveOwnerDestination,sendOwnerNotice,lookupSavedName:(...ids)=>session.contactNames.lookup(...ids),activateReply,mutedContact:key=>muteContact(key,session.contactNames),readSyncedContext:(jid,token)=>session===state.session?session.syncedContext.read(jid,token):[]}));
      if (plugin === assistantPlugin) await run();
      else delivered = (await (owner ? runWithPriority(run) : run())) === true;
    } catch (error) {
      commandFailed = true;
      logger.error(commandLog + ' | falló', error);
    } finally {
      finishSticker?.(delivered);
      if (commandFailed) {
        result = 'error';
        if (explicitCommand && session === state.session && session.connected) {
          await sendReaction(session.sock, message, failureReaction);
        }
      }
      logger.info(`${commandLog} | ${result} | ${Date.now() - started} ms`);
    }
  }

  function isRecent(message, oldestPendingTimestamp) {
    const ts = message?.messageTimestamp;
    const t = Number(typeof ts?.toNumber === 'function' ? ts.toNumber() : ts);
    return t > 0 && t >= oldestPendingTimestamp;
  }
  // Los comandos de una tanda corren a la vez. Duplicados y límites se revisan en orden
  // antes del primer await, y ffmpeg tiene su propia cola.
  function handleCommandBatch(messages, session, since, countRecent=false) {
    const jobs = [];
    for (const message of messages || []) {
      if (session !== state.session) break;
      if (since !== undefined && !isRecent(message, since)) continue;
      jobs.push(handleMessage(message, session, since === undefined, countRecent&&isRecent(message,session.startedAt+1)).catch(() => {
        logger.error('Error procesando mensaje.');
      }));
    }
    return Promise.all(jobs);
  }

  return { handleCommandBatch };
};
