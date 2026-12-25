'use strict';

const config = require('./config');

const fs = require('fs');
const path = require('path');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const logger = require('./utils/logger');
require('./utils/quietSignal').installQuietSignal();
const { getMessageContent, unwrapMessage, dualUploadParentId } = require('./utils/common');
const { loadBaileys } = require('./utils/baileys');
const { checkRateLimit, shouldNotifyLimit, rateLimitMessage, HEAVY_COMMANDS, STICKER_COMMANDS } = require('./utils/rateLimit');
const { isOwner, isOwnerMessage, addOwner, OWNERS } = require('./config/owner');
const { isChatAllowed, getSetting } = require('./config/settings');
const assistantPlugin = require('./plugins/assistant');
const { observeOwner } = require('./services/owner-messenger');
const {classifyOwnerStats,ownerConversationEvent,formatOwnerStats,recentChatCandidates,createSyncedContext}=require('./services/owner-conversations');
const {classifyCallPolicy,classifyMessagePolicy,createCallPolicy,callRejectionNotice,isExemptContact}=require('./services/call-policy');
const {createSpamProtection}=require('./services/spam-protection');
const {isNexusMention}=require('./services/invocation');
const {toleranceNotice}=require('./services/tolerance');
const { parseContactIntent,isContactConfirmation,handleContactApproval }=require('./services/contact-approval');
const { parseAction,executeAction }=require('./services/chat-actions');
const { parseWebSearch }=require('./services/web-search');
const { createReminderService, isReminderRequest }=require('./services/reminders');
const { cleanOutput,formatWhatsAppText,notifyOwner:baseNotifyOwner,createOwnAudit }=require('./services/own-message-audit');
const { createAdminGroup }=require('./services/admin-group');
const { parseLabel }=require('./services/owner-labels');
const { createContactNames }=require('./services/contact-names');
const { updateConnection,startHeartbeat,snapshot:healthSnapshot }=require('./services/health');
const { checkProviders } = require('./services/provider-status');
const { hasMedia: hasAssistantMedia } = require('./services/nwa-chatbot');
const {
  initializeFirebase, isChatMuted, isManualInvocationPaused, isChatbotEnabled, getChatbotMode, setChatbotMode, setChatMuted, setOwnerLabel, getOwnerLabel, recordBotReply, hasBotReplyProof, recordOwnerConversation, getOwnerConversationStats, recordExistingConversations, getExistingConversations, memoryToken, getCallRejectMode, setCallRejectMode, pauseSpamChats,
} = require('./services/firebase');
const { findLink } = require('./utils/linkMedia');
const { rememberSoundSticker } = require('./utils/soundSticker');
const { installSendLimiter, sendAssistantMessage } = require('./utils/sendLimiter');
const { updateAssistantProfileStatus,readAssistantProfileStatus } = require('./utils/profileStatus');
const { installGroupCache, cachedGroupMetadata, getCachedGroupMetadata } = require('./utils/groupCache');
const { startTempCleaner } = require('./utils/tempCleaner');
const { printBanner } = require('./utils/banner');
const { installPendingProgress, watchConfirmations } = require('./utils/pendingProgress');
const { installOfflineBatch, countConfirmations } = require('./utils/offlineBatch');
const { createLoadProfile } = require('./utils/loadProfile');
const { logUploadErrors, uploadAgent } = require('./utils/mediaUpload');
const { useKeyWriteBehind, discardPendingKeys, removeSkippedKeyFiles, installExitFlush } = require('./utils/keyWriteBehind');
const { installFluentFfmpegQueue, runWithPriority } = require('./utils/ffmpegQueue');
installFluentFfmpegQueue();

const commands = new Map();
for (const name of ['stickers', 'stickeraudio', 'reaccion', 'toimg', 'tomp4', 'cmp3', 'namesticker', 'recortar', 'owner', 'menu', 'voice']) {
  const plugin = require(`./plugins/${name}`);
  for (const c of [plugin.command, ...(plugin.aliases || [])]) commands.set(c, plugin);
}
for (const c of [assistantPlugin.command, ...(assistantPlugin.aliases || [])]) commands.set(c, assistantPlugin);

const AUTH_DIR = path.join(__dirname, 'baileys_auth_info');
const QR_FILE = path.join(__dirname, 'qr.txt');
let pairingNumber = (process.env.PAIRING_NUMBER || config.PAIRING_NUMBER || '').replace(/\D/g, '');
let pairingAsked = !!pairingNumber;
let sessionReset = false;
let wasConnected = false;
let skippedKeysRemoved = false;

function isLinked(creds) {
  return !!(creds.registered || creds.account);
}

function confirmWithEnter(rl) {
  return new Promise((resolve) => {
    const done = (ok) => {
      rl.off('line', onLine);
      rl.off('SIGINT', onCancel);
      resolve(ok);
    };
    const onLine = () => done(true);
    const onCancel = () => {
      rl.setPrompt('');
      rl.write(null, { ctrl: true, name: 'u' });
      done(false);
    };
    rl.on('line', onLine);
    rl.on('SIGINT', onCancel);
    rl.setPrompt('Presiona Enter para confirmar o Ctrl + C para escribirlo otra vez. ');
    rl.prompt();
  });
}

function askPairingNumber() {
  if (!process.stdin.isTTY) return Promise.resolve('');
  const readline = require('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const question = (q) => new Promise((resolve) => rl.question(q, (a) => resolve(String(a || '').trim())));
  const askMode = async () => {
    console.log('\n¿Cómo quieres vincular el bot?');
    console.log('1. Con código');
    console.log('2. Con QR');
    const mode = await question('Escribe 1 o 2: ');
    if (mode === '1' || mode === '2') return mode;
    console.log('Opción no válida.');
    return askMode();
  };
  const askNumber = async () => {
    console.log('\nEscribe el número de WhatsApp del bot todo junto, sin espacios y con el código de país.');
    console.log('Ejemplo: 50212345678 o +50212345678.');
    const num = (await question('Número: ')).replace(/\D/g, '');
    if (num.length >= 8 && num.length <= 15) return confirmNumber(num);
    console.log('Número no válido. Escríbelo todo junto con el código de país, por ejemplo 50212345678 o +50212345678.');
    return askNumber();
  };
  const confirmNumber = async (num) => {
    console.log(`\n¿Estás seguro de que +${num} es el número que vas a vincular?`);
    console.log('Si te equivocaste, el código no va a funcionar y vas a tener que cerrar el bot y empezar otra vez.');
    return (await confirmWithEnter(rl)) ? num : askNumber();
  };
  return askMode()
    .then((mode) => (mode === '1' ? askNumber() : ''))
    .finally(() => rl.close());
}

function askOwnerNumber() {
  if (!process.stdin.isTTY || OWNERS.length) return Promise.resolve();
  const readline = require('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('\nAhora escribe TU número personal, el del dueño del bot. No es para vincular: sirve para que el bot te reconozca y puedas usar los comandos de dueño.');
  console.log('Después de esto aparece el QR o el código para vincular.');
  console.log('Escríbelo todo junto, sin espacios y con el código de país. Ejemplo: 50212345678 o +50212345678.');
  const ask = () => new Promise((resolve) => {
    rl.question('Número del dueño: ', (answer) => {
      const num = String(answer || '').replace(/\D/g, '');
      if (!num) return resolve(ask());
      if (num.length < 8 || num.length > 15) {
        console.log('Número no válido. Escríbelo todo junto con el código de país, por ejemplo 50212345678 o +50212345678.');
        return resolve(ask());
      }
      resolve(confirm(num));
    });
  });
  const confirm = async (num) => {
    console.log(`\n¿Estás seguro de que +${num} es tu número de WhatsApp?`);
    console.log('Si no es tu número, el bot no te va a reconocer como dueño y vas a tener que esperar entre comandos como los demás.');
    console.log('Además, la persona que tenga ese número podrá usar el bot sin límites.');
    if (!(await confirmWithEnter(rl))) return ask();
    try {
      addOwner(num);
      console.log(`Dueño guardado: ${num}`);
    } catch (e) {
      console.log(`No se pudo guardar el dueño: ${e.message}`);
    }
  };
  return ask().finally(() => rl.close());
}

const DEBUG_RECEIVE = process.env.BOT_DEBUG_RECEIVE === '1';
const STARTUP_GRACE_S = 120;
function newCommandSession() {
  return {
    sock: null,
    connected: false,
    waiting: null,
    handledIds: new Set(),
    assistantBatches: new Map(),
    adminQueue: Promise.resolve(),
    statsQueue: Promise.resolve(),
    contactNames: createContactNames(),
    syncedContext:createSyncedContext(),
    existingSeen:new Map(),
    startedAt: Math.floor(Date.now() / 1000),
  };
}

let activeSession = newCommandSession();
const adminGroup=createAdminGroup({getDb:async()=>(await initializeFirebase()).rtdb,logger});
const resolveOwnerDestination=sock=>adminGroup.destination(sock);
const callPolicy=createCallPolicy({getMode:getCallRejectMode,setMode:setCallRejectMode,logger});
const spamProtection=createSpamProtection();
const notifyOwner=(sock,event)=>baseNotifyOwner(sock,event,resolveOwnerDestination,rememberAssistantReply);
const ownAudit=createOwnAudit({notify:notifyOwner});
async function reminderDestination(sock,chatId){
  if(chatId.endsWith('@g.us'))return await adminGroup.authorized(sock,chatId)?chatId:null;
  if(adminGroup.isSelf(sock,chatId))return adminGroup.destination(sock);
  return chatId;
}
const reminderService=createReminderService({
  getDb:async()=>(await initializeFirebase()).rtdb,
  canDeliver:async chatId=>{
    const session=activeSession;
    if(!session.connected||!session.sock)return false;
    const dest=await reminderDestination(session.sock,chatId);
    if(!dest)return false;
    if(dest.endsWith('@g.us'))return true;
    return getSetting('private')!==false&&await isChatbotEnabled()&&!await isChatMuted(chatId);
  },
  send:async(chatId,content)=>{
    const session=activeSession;
    if(!session.connected||!session.sock)throw Error('Entrega no disponible.');
    const dest=await reminderDestination(session.sock,chatId);
    if(!dest||session!==activeSession||!session.connected)throw Error('Conexión no disponible.');
    if(!dest.endsWith('@g.us')&&(getSetting('private')===false||!await isChatbotEnabled()||await isChatMuted(chatId)))throw Error('Entrega pausada.');
    const sent=dest.endsWith('@g.us')?await adminGroup.send(session.sock,content,dest):await session.sock.sendMessage(dest,content);
    if(!sent?.key?.id)throw Error('Entrega no confirmada.');
    rememberAssistantReply(dest,sent.key.id,'text');
    return sent;
  },
  logger,
});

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

async function withConnectedSocket(session, run) {
  while (session === activeSession && !session.connected) {
    if (!session.waiting) {
      let wake;
      const promise = new Promise(resolve => { wake = resolve; });
      session.waiting = { promise, wake };
    }
    await session.waiting.promise;
  }
  if (session === activeSession) return run(session.sock);
}

function wakeSession(session) {
  session.waiting?.wake();
  session.waiting = null;
}

let connectionInProgress = false;
let reconnectTimer = null;
let reconnectAttempts = 0;

const sentIds = new Set();
const assistantSentIds = new Map();
function rememberAssistantReply(chatId,id,type='text',country=null) {
  if(!id)return;
  assistantSentIds.set(id,{chatId,type,country});
  if(typeof recordBotReply==='function')void recordBotReply(chatId,id,type,country).catch(()=>logger.warn('[NWA] No se confirmó la prueba persistente de un envío propio.'));
  if(assistantSentIds.size>500)assistantSentIds.delete(assistantSentIds.keys().next().value);
}
function canRecall(jid,id,operation='recall'){
  const item=assistantSentIds.get(id);
  return !!item&&item.chatId===jid&&(operation!=='edit'||item.type==='text')&&(operation!=='contact'||item.type==='contact')&&(!operation.startsWith('contact:')||(item.type==='contact'&&item.country===operation.slice(8)));
}
async function canRecallStored(jid,id,operation='recall'){
  if(canRecall(jid,id,operation))return true;
  try{return typeof hasBotReplyProof==='function'&&await hasBotReplyProof(jid,id,operation);}catch{return false;}
}
function isNexusQuote(message,sock,chatId) {
  const content=unwrapMessage(message?.message);
  const ctx=content?.extendedTextMessage?.contextInfo || content?.imageMessage?.contextInfo || content?.videoMessage?.contextInfo || content?.documentMessage?.contextInfo || content?.audioMessage?.contextInfo;
  if(!ctx?.stanzaId||!ctx.quotedMessage)return false;
  if(canRecall(chatId,ctx.stanzaId))return true;
  // Después de reiniciar, una cita al texto con marca Nexus del propio número también sirve.
  const own=[sock?.user?.id,sock?.user?.lid].filter(Boolean).map(j=>j.replace(/:\d+@/,'@'));
  const participant=String(ctx.participant||'').replace(/:\d+@/,'@');
  if(!own.includes(participant))return false;
  const quote=getMessageContent({message:ctx.quotedMessage});
  return /^\*Nexus\*(?:\s|$)/.test(quote);
}
function rememberSent(id) {
  if (!id) return;
  sentIds.add(id);
  if (sentIds.size > 500) sentIds.delete(sentIds.values().next().value);
}

function trackSentMessages(s) {
  const sendMessage = s.sendMessage.bind(s);
  s.sendMessage = async (jid, content, options) => {
    const sent = await sendMessage(jid, content, options);
    rememberSent(sent?.key?.id);
    return sent;
  };
  const relayMessage = s.relayMessage.bind(s);
  s.relayMessage = async (jid, msg, options) => {
    rememberSent(options?.messageId);
    const id = await relayMessage(jid, msg, options);
    rememberSent(id);
    return id;
  };
}

const COOLDOWN_RETRIES = 15;
const WAIT_REASONS = new Set(['cooldown', 'heavyCooldown']);

function limitId(key, senderId) {
  const phone = [key?.participantAlt, key?.remoteJidAlt, key?.senderPn, senderId]
    .find((jid) => typeof jid === 'string' && jid.endsWith('@s.whatsapp.net'));
  return (phone || senderId).replace(/:\d+@/, '@');
}

const MAX_LOGGED_TEXT = 100;

function describeCommand(message, body, isGroup, sourceSock) {
  let where = 'privado';
  if (isGroup) {
    const meta = getCachedGroupMetadata(message.key.remoteJid, sourceSock);
    where = `"${meta?.subject || 'grupo'}"`;
  }
  const text = body.replace(/\s+/g, ' ').slice(0, MAX_LOGGED_TEXT);
  return `En ${where}: ${text}`;
}

// Controles de mensajes de lenguaje natural, exclusivamente para el propietario verificado.
async function applyMessagePolicy(action,sock,message,{group=false}={}){
 const jid=message.key.remoteJid;
 if(action==='status'){
  const mode=await getChatbotMode();
  return '💬 Respuestas automáticas: '+(mode==='off'?'apagadas':mode==='voice'?'solo voz':'solo texto')+'.'+(!group?' Este chat: '+(await isChatMuted(jid)?'silenciado':'habilitado')+'.':'')+' No modifica las notificaciones de WhatsApp.';
 }
 if(action==='mute'||action==='unmute'){
  if(group)return 'Para silenciar un chat concreto, escribe @Nexus silencia este chat dentro del chat privado correspondiente.';
  if(action==='mute'&&[jid,message.key.remoteJidAlt].some(id=>isExemptContact(id)))return 'Este contacto tiene una excepción de silencio configurada por ti.';
  if(await setChatMuted(jid,action==='mute')===false)return 'No se cambió el silencio: el contacto está protegido.';
  const name=jid;return action==='mute'?'🔇 Respuestas y memoria automáticas pausadas en '+name+'. Se conserva la invocación manual @Nexus.':'🔊 Silencio del propietario retirado en '+name+'. Se respeta el modo global y la privacidad del chat.';
 }
 const mode=await setChatbotMode(action);
 await updateAssistantProfileStatus(sock,mode!=='off',logger,true);
 return '💬 Respuestas automáticas de Nexus: '+(mode==='off'?'desactivadas. @Nexus sigue disponible.':mode==='voice'?'activadas, solo audio.':'activadas, solo texto.')+' No cambia las llamadas ni las notificaciones del teléfono.';
}

// Ruta administrativa exclusiva: nunca invoca proveedores de IA ni almacena contexto de grupos.
async function handleAdminGroup(message,session,body,live){
  const jid=message.key.remoteJid,sock=session.sock;
  if(!live||!message.key.fromMe||!sock||session!==activeSession)return false;
  const command=body.trim().toLowerCase();
  const registration=command==='#registro';
  const stats=classifyOwnerStats(body);
  const calls=classifyCallPolicy(body);
  const messagesMode=classifyMessagePolicy(body);
  const labelCommand=/^#etiqueta(?:\s|$)/i.test(body);
  const known=['#estado','#diagnostico','#perfil','#bio','#on','#off','#voz on','#voz off','#ayudaregistro','#help','#ayuda','#verificarowner'].includes(command);
  const action=parseAction(body);
  const contact=!!parseContactIntent(body)||isContactConfirmation({message,text:body,sock,chatId:jid,adminAuthorized:true});
  if(!registration&&!labelCommand&&!known&&!contact&&!action&&!stats&&!calls&&!messagesMode&&!isReminderRequest(body))return false;
  if(!firstTime(message,session.handledIds))return true;
  // Reservar en el orden de llegada antes de consultar metadatos de red.
  const operation=session.adminQueue.catch(()=>{}).then(async()=>{
  if(session!==activeSession||!session.connected)return true;
  if(registration){
    if(!await adminGroup.register(sock,message))return true;
    try{await reminderService.transferOwnerReminders([sock.user?.id,sock.user?.lid],jid);}catch{logger.warn('[NWA] Migración de recordatorios sin confirmar.');}
    await adminGroup.send(sock,{text:'✅ *Nexus* Registro privado vinculado. Los avisos administrativos y los recordatorios personales llegarán aquí. Los demás grupos siguen sin IA.'},jid);
    return true;
  }
  if(!await adminGroup.authorized(sock,jid))return true;
  const reply=async text=>{
    const sent=await adminGroup.send(sock,{text:formatWhatsAppText(cleanOutput('*Nexus* '+text))},jid,{quoted:message});
    rememberAssistantReply(jid,sent.key.id,'text');return sent;
  };
  if(calls){
    try{await reply(await callPolicy.command(calls));}catch{await reply('No pude confirmar el estado de las llamadas en Firebase.');}
    return true;
  }
  if(messagesMode){
    try{await reply(await applyMessagePolicy(messagesMode,sock,message,{group:true}));}catch{await reply('No pude confirmar el estado de los mensajes en Firebase.');}
    return true;
  }
  if(stats){
    try{
      await session.statsQueue.catch(()=>{});
      const rows=await getOwnerConversationStats();
      let existingRows={};try{if(typeof getExistingConversations==='function')existingRows=await getExistingConversations();}catch{logger.warn('[Estadísticas] No se pudieron consultar chats existentes.');}
      await reply(await formatOwnerStats(rows,{existingRows,lookup:(...ids)=>session.contactNames.lookup(...ids),label:getOwnerLabel,allowed:async ids=>{for(const id of ids)if(await isChatMuted(id))return false;return true;}}));
    }catch{await reply('No pude consultar las estadísticas en Firebase.');}
    return true;
  }
  if(labelCommand){
    const item=parseLabel(body,message,sock,canRecall);
    if(!item){await reply('Cita un recado de Nexus y escribe #etiqueta Nombre, o indica #etiqueta ID@lid | Nombre.');return true;}
    if(!await adminGroup.authorized(sock,jid))return true;
    await setOwnerLabel(item.jid,item.label);
    await reply('✅ Etiqueta registrada: '+item.label+' ('+item.jid+').');return true;
  }
  if(contact){
    await handleContactApproval({message,text:body,sock,chatId:jid,owner:true,reply,adminAuthorized:true,registerSent:rememberAssistantReply,canSend:async target=>await adminGroup.authorized(sock,jid)&&!await isChatMuted(target)});
    return true;
  }
  if(action){
    await executeAction({action,chatId:jid,message,sock,owner:true,adminAuthorized:true,canRecall:canRecallStored,enabled:()=>adminGroup.authorized(sock,jid),reply,registerSent:rememberAssistantReply,notifyOwner,sendAction:content=>adminGroup.send(sock,content,jid)});
    return true;
  }
  if(isReminderRequest(body)){
    const r=await reminderService.handle({chatId:jid,text:body,messageId:message.key.id,adminAuthorized:true});
    if(r?.text)await reply(r.text);return true;
  }
  if(['#on','#off','#voz on','#voz off'].includes(command)){
    const mode=await setChatbotMode(command==='#on'?'text':command==='#off'?'off':command==='#voz on'?'voice':'voice-off');
    await updateAssistantProfileStatus(sock,mode!=='off',logger,true);
    await reply('Modo global: '+mode+'. Solo afecta chats privados; este grupo es administrativo.');
    return true;
  }
  if(command==='#verificarowner'){await reply('✅ Propietario verificado: mensaje emitido desde tu cuenta vinculada y grupo administrativo exclusivo.');return true;}
  if(command==='#perfil'||command==='#bio'){
    const p=await readAssistantProfileStatus(sock);
    await reply('Perfil Nexus vinculado\nNombre: '+String(sock.user?.name||'No disponible').slice(0,100)+'\nBiografía: '+(p.available?(p.status||'vacía'):'No verificable'));
    return true;
  }
  if(command==='#estado'||command==='#diagnostico'){
    const h=healthSnapshot();
    await reply('🩺 Estado Nexus\nWhatsApp: '+(h.connected?'conectado':'desconectado')+'\nModo privado: '+await getChatbotMode()+'\nTiempo activo: '+Math.floor(h.uptimeSeconds/60)+' min\nMemoria RSS: '+h.memoryMiB+' MiB\nFirebase: '+(h.lastError?'último intento falló':h.lastWrite?'heartbeat confirmado':'pendiente'));
    return true;
  }
  await reply('Registro administrativo: #estado, #diagnostico, #perfil, #bio, #on, #off, #voz on/off; recordatorios, encuestas, reacciones, consulta de ubicación estática citada, edición/retirada de mensajes propios contactos con confirmación citada y #etiqueta para poner nombre a un ID, #conversaciones para tus estadísticas privadas, #juego on/off y #llamadas para gestionar llamadas. No hay conversación IA en grupos.');
  return true;
  });
  session.adminQueue=operation;
  return operation;
}
async function handleMessage(message, session, live = false, countRecent = false) {
  if (!message?.message) return;
  const fromMe = !!message.key.fromMe;
  if (fromMe && sentIds.has(message.key.id)) return;
  const chatId = message.key.remoteJid;
  if (!chatId || chatId === 'status@broadcast' || chatId.endsWith('@newsletter')) return;

  let body = getMessageContent(message);
  // Una respuesta propia nunca reentra como consulta aunque Baileys entregue el eco antes del ACK.
  if(fromMe && /^\*Nexus\*(?:\s|$)/.test(body))return;
  if ((live||countRecent) && fromMe && chatId !== 'status@broadcast' && !chatId.endsWith('@g.us')) {
    // El registro de actividad nunca debe retrasar la llegada a la cola de IA.
    if(live)void observeOwner(message).catch(()=>logger.warn('No se pudo guardar la última actividad del propietario.'));
    // Estadística explícitamente solicitada por el dueño. Nunca se usa para responder a terceros.
    if(session===activeSession&&session.connected&&getSetting('private')!==false){
      const event=ownerConversationEvent(message,session.sock,{body,media:hasAssistantMedia(message),quotedBot:isNexusQuote(message,session.sock,chatId)});
      if(event&&typeof recordOwnerConversation==='function'){
        session.statsQueue=session.statsQueue.catch(()=>{}).then(async()=>{
          if(session!==activeSession||!session.connected||sentIds.has(message.key.id)||await canRecallStored(chatId,message.key.id))return;
          await recordOwnerConversation(event);
        }).catch(()=>logger.warn('[Estadísticas] No se pudo registrar una interacción.'));
      }
    }
  }
  if(live&&!fromMe&&session===activeSession&&session.connected&&!chatId.endsWith('@g.us')&&typeof pauseSpamChats==='function'){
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
    if(!(live||(countRecent&&isRecent(message,Math.floor(Date.now()/1000)-30)))||!session.sock?.user?.id||session!==activeSession||!session.connected)return;
    if(!firstTime(message,session.handledIds))return;
    const operation=session.adminQueue.catch(()=>{}).then(async()=>{
      if(session!==activeSession||!session.connected)return;
      const dest=await adminGroup.destination(session.sock);if(!dest)return;
      const text=explicitCall?await callPolicy.command(requestedCallMode):await applyMessagePolicy(requestedMessageMode,session.sock,message);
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
  const cmd = body ? body.split(/\s+/, 1)[0].toLowerCase() : '';
  const isGroup = chatId.endsWith('@g.us');
  const senderId = (message.key.participant || chatId).replace(/:\d+@/, '@');
  const owner = fromMe || isOwnerMessage(message.key, senderId);
  const assistantOwner=fromMe&&!!session.sock?.user?.id;
  let plugin = commands.get(cmd);

  // Única excepción: administración del grupo de una sola persona, sin IA ni memoria.
  if(isGroup&&await handleAdminGroup(message,session,body,live))return;
  // En grupos, solo comandos explícitos de menú y creación de stickers.
  if (isGroup && (!plugin || plugin === assistantPlugin || !['#menu', '#s', '#sticker', '#stiker', '#s+a'].includes(cmd))) return;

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
  const commandLog = plugin===assistantPlugin || plugin.command==='#voz'
    ? `[NWA] Chat privado | ${body.startsWith('#')?cmd:fromMe?'invocación del propietario':'mensaje entrante'}`
    : describeCommand(message, body, isGroup, session.sock);
  // Los controles de silencio de la IA no desactivan stickers ni menú.
  if ((!automaticAssistant&&plugin===assistantPlugin) || plugin.command === '#voz') {
    try {
      const muted = await isChatMuted(chatId);
      if (muted && cmd!=='#privacidad' && !(owner && ['#on', '#off', '#unmute', '#estado', '#bio', '#voz', '#tts', '#diagnostico', '#perfil'].includes(cmd))) return;
    } catch (error) {
      logger.error(`No se pudo verificar el estado persistente: ${error.message}`);
      return;
    }
  }
  const assistantChatTypeEnabled = isGroup ? getSetting('groups') !== false : getSetting('private') !== false;
  const chatAllowed = isChatAllowed(isGroup, chatId)
    || (plugin === assistantPlugin && assistantChatTypeEnabled);
  if (!owner && (plugin.ownerOnly || !chatAllowed)) return logger.info(commandLog);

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
    if(session !== activeSession)return;
    const blocked=mentionInvocation&&typeof isManualInvocationPaused==='function'?await isManualInvocationPaused(chatId):await isChatMuted(chatId);
    if(blocked)return;
    const globalEnabled=await isChatbotEnabled();
    if(mentionInvocation&&await isChatMuted(chatId)){
      // Solo la invocación literal atraviesa el silencio del dueño, nunca los mensajes normales.
      batch=batch.filter(item=>isNexusMention(item.body));
    }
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
    if(!liveAction||session!==activeSession||!session.connected||!event?.milestones?.length)return;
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
    return session === activeSession && (manualInvocation || await isChatbotEnabled()) && !(mentionInvocation&&typeof isManualInvocationPaused==='function'?await isManualInvocationPaused(chatId):await isChatMuted(chatId));
  };
  const reply = async (txt, {skipTyping=false} = {}) => {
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
      logger.error(`Error en reply: ${err.message}`);
    }
  };

  // El chatbot tiene su propio flujo y no comparte esperas ni límites de stickers.
  if (plugin !== assistantPlugin) {
    const checkLimit = () => checkRateLimit(limitId(message.key, senderId), {
      chatId,
      isGroup,
      heavy: HEAVY_COMMANDS.has(cmd) || (STICKER_COMMANDS.has(cmd) && !!findLink(body)),
      sticker: STICKER_COMMANDS.has(cmd),
      exempt: owner,
      full: getSetting('rateLimit') !== false,
    });
    let limit = checkLimit();
    for (let i = 0; i < COOLDOWN_RETRIES && limit.limited && WAIT_REASONS.has(limit.reason); i++) {
      await new Promise((r) => setTimeout(r, limit.remaining * 1000));
      if (session !== activeSession) return;
      limit = checkLimit();
    }
    if (limit.limited) {
      logger.info(commandLog);
      if (shouldNotifyLimit(limit)) await reply(rateLimitMessage(limit));
      return;
    }
  }

  if (plugin.logsCommand) message.commandLog = commandLog;
  else logger.info(commandLog);

  try {
    const run = () => withConnectedSocket(session, sock => plugin.handler(message, sock, reply, isGroup, body, (plugin===assistantPlugin||plugin.command==='#voz')?assistantOwner:owner, assistantMessages, showAssistantTyping, {manualInvocation,mentionInvocation,selfChat,liveAction,reminderService,canRecall:canRecallStored,registerSent:rememberAssistantReply,notifyOwner,onTolerance,resolveOwnerDestination,lookupSavedName:(...ids)=>session.contactNames.lookup(...ids),readSyncedContext:(jid,token)=>session===activeSession?session.syncedContext.read(jid,token):[]}));
    if (plugin === assistantPlugin) await run();
    else await (owner ? runWithPriority(run) : run());
  } catch (e) {
    logger.error(`Error ejecutando ${cmd}: ${e?.stack || e}`);
  }
}

function isRecent(message, oldestPendingTimestamp) {
  const ts = message?.messageTimestamp;
  const t = Number(typeof ts?.toNumber === 'function' ? ts.toNumber() : ts);
  return t > 0 && t >= oldestPendingTimestamp;
}

const MAX_HANDLED_IDS = 1000;

function firstTime(message, handledIds,canonicalChat) {
  const { remoteJid, fromMe, id } = message.key;
  if (!id) return true;
  const prefix = `${canonicalChat||remoteJid},${fromMe ? 1 : 0},`;
  const parent = dualUploadParentId(message);
  const keys = parent ? [prefix + parent, prefix + id] : [prefix + id];
  const seen = keys.some(key => handledIds.has(key));
  for (const key of keys) handledIds.add(key);
  while (handledIds.size > MAX_HANDLED_IDS) handledIds.delete(handledIds.values().next().value);
  return !seen;
}

// Los comandos de una tanda corren a la vez. Duplicados y límites se revisan en orden
// antes del primer await, y ffmpeg tiene su propia cola.
function handleCommandBatch(messages, session, since, countRecent=false) {
  const jobs = [];
  for (const message of messages || []) {
    if (session !== activeSession) break;
    if (since !== undefined && !isRecent(message, since)) continue;
    jobs.push(handleMessage(message, session, since === undefined, countRecent&&isRecent(message,session.startedAt+1)).catch((e) => {
      logger.error(`Error procesando mensaje: ${e.message}`);
    }));
  }
  return Promise.all(jobs);
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  const delay = Math.min(5000 * (2 ** reconnectAttempts), 5 * 60 * 1000);
  reconnectAttempts++;
  logger.info(`Nuevo intento de conexión en ${Math.round(delay / 1000)} segundos.`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectToWhatsApp();
  }, delay);
}

const VERSION_TTL_MS = 60 * 60 * 1000;
const VERSION_TIMEOUT_MS = 10 * 1000;
let cachedVersion = null;

async function waVersion(baileys, fetchLatestBaileysVersion) {
  if (cachedVersion && Date.now() - cachedVersion.at < VERSION_TTL_MS) return cachedVersion.version;
  const withTimeout = (promise) => {
    let timer;
    return Promise.race([
      promise.catch(() => null),
      new Promise((resolve) => { timer = setTimeout(resolve, VERSION_TIMEOUT_MS, null); }),
    ]).finally(() => clearTimeout(timer));
  };
  let latest = null;
  if (typeof baileys.fetchLatestWaWebVersion === 'function') {
    latest = await withTimeout(baileys.fetchLatestWaWebVersion({ signal: AbortSignal.timeout(VERSION_TIMEOUT_MS) }));
  }
  if (latest?.version && latest.isLatest !== false) {
    cachedVersion = { version: latest.version, at: Date.now() };
    return latest.version;
  }
  latest = await withTimeout(fetchLatestBaileysVersion());
  return latest?.version || null;
}

async function connectToWhatsApp() {
  if (connectionInProgress) return;
  connectionInProgress = true;

  try {
    const baileys = await loadBaileys();
    const {
      default: makeWASocket,
      useMultiFileAuthState,
      DisconnectReason,
      fetchLatestBaileysVersion,
      makeCacheableSignalKeyStore,
      Browsers,
      proto,
    } = baileys;

    const baileysLogger = DEBUG_RECEIVE
      ? pino({ level: 'debug' }, pino.destination(path.join(__dirname, 'logs', 'baileys-debug.log')))
      : pino({ level: 'silent' });
    const loadProfile = createLoadProfile();
    loadProfile.wrapLogger(baileysLogger);
    logUploadErrors(baileysLogger);
    watchConfirmations(baileysLogger);
    countConfirmations(baileysLogger);
    let { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    if (!isLinked(state.creds) && !sessionReset) {
      sessionReset = true;
      discardPendingKeys();
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      ({ state, saveCreds } = await useMultiFileAuthState(AUTH_DIR));
    }
    if (!skippedKeysRemoved) {
      skippedKeysRemoved = true;
      removeSkippedKeyFiles(AUTH_DIR);
    }
    if (!isLinked(state.creds) && !pairingAsked) {
      pairingAsked = true;
      pairingNumber = await askPairingNumber();
      await askOwnerNumber();
    }
    const version = await waVersion(baileys, fetchLatestBaileysVersion);
    let opened = false;

    const linked = isLinked(state.creds);
    const browser = ['Nexus', ...Browsers.ubuntu('Chrome').slice(1)];
    logger.info('[WhatsApp] Dispositivo configurado: Nexus | ' + (linked ? 'sesión guardada; conectando.' : 'sin sesión; esperando vinculación.'));
    const currentSock = makeWASocket({
      ...(version ? { version } : {}),
      browser,
      logger: baileysLogger,
      fetchAgent: uploadAgent,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(useKeyWriteBehind(state.keys), baileysLogger),
      },
      connectTimeoutMs: 60000,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldIgnoreJid: jid => !!jid && (jid.endsWith('@broadcast') || jid.endsWith('@newsletter')),
      getMessage: async () => undefined,
      cachedGroupMetadata: jid => cachedGroupMetadata(jid, currentSock),
    });
    const session = activeSession;
    installSendLimiter(currentSock, run => withConnectedSocket(session, run));
    trackSentMessages(currentSock);
    adminGroup.attach(currentSock);
    installGroupCache(currentSock);
    installPendingProgress(currentSock);
    installOfflineBatch(currentSock);
    loadProfile.install(currentSock);
    session.sock = currentSock;

    if (DEBUG_RECEIVE) {
      currentSock.ws.prependOnceListener('close', code => {
        logger.info(`Cierre WebSocket de WhatsApp. Código: ${code ?? 'desconocido'}.`);
      });
    }

    currentSock.ev.on('creds.update', saveCreds);
    currentSock.ev.on('call', calls=>{
      if(currentSock!==activeSession.sock||!session.connected)return;
      void callPolicy.onCalls(currentSock,calls,{isActive:()=>currentSock===activeSession.sock&&session.connected,onRejected:async event=>{
        if(currentSock!==activeSession.sock||!session.connected)return;
        const dest=await adminGroup.destination(currentSock);if(!dest)return;
        let name=session.contactNames.lookup(event.from,event.phone);
        if(!name)for(const id of [event.from,event.phone]){try{name=await getOwnerLabel(id);}catch{}if(name)break;}
        if(currentSock!==activeSession.sock||!session.connected)return;
        const text=callRejectionNotice({...event,name});if(!text)return;
        const sent=await adminGroup.send(currentSock,{text},dest);
        rememberAssistantReply(dest,sent.key.id,'text');
      }}).catch(()=>logger.warn('[Llamadas] No se verificó el modo o el origen; no se rechazó.')); 
    });

    let pairingCode = '';
    let codeRequested = false;
    let pairingShown = false;
    const showPairingCode = async () => {
      codeRequested = true;
      try {
        const code = (await currentSock.requestPairingCode(pairingNumber)).match(/.{1,4}/g).join('-');
        if (currentSock !== activeSession.sock) return;
        pairingCode = code;
        pairingShown = true;
        console.log(`\nCódigo de vinculación: ${code}`);
        console.log('Ponlo en WhatsApp: Dispositivos vinculados > Vincular un dispositivo > Vincular con el número de teléfono.');
        console.log('Dura unos 2 minutos. Si vence, aquí sale otro.');
        console.log('No cierres el bot hasta que diga "Bot Conectado".');
        const startCmd = 'reinicia el servidor con npm start o node index.js';
        console.log(`¿Código no válido? Revisa el número configurado. Para cambiarlo, cierra con Ctrl+C y ${startCmd}.`);
        logger.info('[WhatsApp] Código de vinculación generado. Pendiente de autorización en el teléfono.');
      } catch (e) {
        logger.warn(`No se pudo pedir el código (${e.message}). Reintentando en 5 segundos.`);
        setTimeout(() => {
          if (currentSock === activeSession.sock && !isLinked(state.creds)) showPairingCode();
        }, 5000);
      }
    };

    currentSock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (currentSock !== activeSession.sock) return;
      if (qr && pairingNumber) {
        if (!codeRequested && !isLinked(state.creds)) showPairingCode();
      } else if (qr) {
        pairingShown = true;
        qrcode.generate(qr, { small: true });
        try { fs.writeFileSync(QR_FILE, qr); } catch {}
        logger.info('QR nuevo listo para escanear (qr.txt).');
      }

      if (connection === 'close') {
        session.connected = false;
        if (!opened) cachedVersion = null;
        const error = lastDisconnect?.error;
        const code = error?.output?.statusCode ?? error?.data?.reason ?? error?.statusCode;
        updateConnection(false,code);
        const loggedOut = code === DisconnectReason.loggedOut;
        const disconnectMessage = `[WhatsApp] Conexión cerrada | código: ${code ?? 'desconocido'} | detalle: ${error?.message || 'sin detalle'}.`;
        if (code === DisconnectReason.restartRequired) logger.info('[WhatsApp] Reinicio de conexión solicitado por WhatsApp; se conservará la sesión.');
        else logger.warn(disconnectMessage);
        if (code === 403) logger.error('[WhatsApp] Acceso rechazado (403). Revisa el estado de la cuenta en WhatsApp.');
        if (loggedOut) {
          activeSession = newCommandSession();
          wakeSession(session);
          if (wasConnected) {
            logger.error('WhatsApp cerró la sesión del bot. Hay que vincularlo otra vez.');
          } else {
            logger.error('La vinculación no se completó y WhatsApp cerró la sesión.');
            console.log('Suele pasar si el bot se cerró mientras WhatsApp cargaba o si falló el internet. Vamos a intentarlo otra vez.');
            console.log('Si vuelve a pasar, vincula con QR escaneándolo desde otro celular o la computadora.');
          }
          discardPendingKeys();
          try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch {}
          sessionReset = true;
          wasConnected = false;
          pairingAsked = !!(process.env.PAIRING_NUMBER || config.PAIRING_NUMBER);
          if (!pairingAsked) pairingNumber = '';
          reconnectAttempts = 0;
          scheduleReconnect();
          return;
        }

        // Otra copia abrió esta misma sesión. Si se reconecta, las dos se quitan la sesión sin parar
        if (code === DisconnectReason.connectionReplaced) {
          activeSession = newCommandSession();
          wakeSession(session);
          logger.error('Otra copia del bot abrió esta misma sesión, así que esta se detiene.');
          console.log('Cierra la otra copia y vuelve a abrir el bot si quieres usar esta.');
          return;
        }

        if (code === DisconnectReason.restartRequired) reconnectAttempts = 0;

        if (pairingShown && !isLinked(state.creds)) {
          reconnectAttempts = 0;
          if (pairingCode) console.log('\nEl código anterior ya no sirve. En unos segundos sale otro.');
        }
        scheduleReconnect();
        currentSock.ev.flush();
      }

      if (connection === 'open') {
        opened = true;
        session.connected = true;
        updateConnection(true);
        wakeSession(session);
        wasConnected = true;
        reconnectAttempts = 0;
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        try { fs.unlinkSync(QR_FILE); } catch {}
        logger.info('[WhatsApp] Bot Conectado | sesión activa.');
        logger.info('[IA] Chat privado habilitado según el modo del propietario | memoria y recados sujetos a permisos.');
        // Sincroniza el estado visible una vez al conectar; el módulo evita reintentos repetidos.
        (async () => { try { await updateAssistantProfileStatus(currentSock, await isChatbotEnabled(), logger); } catch (error) { logger.warn(`No se pudo consultar el estado del chatbot para la biografía: ${error.message}`); } })();
        startTempCleaner();
      }
    });

    currentSock.ev.on('contacts.upsert', contacts=>{if(currentSock===activeSession.sock)session.contactNames.observe(contacts);});
    currentSock.ev.on('contacts.update', contacts=>{if(currentSock===activeSession.sock)session.contactNames.observe(contacts);});
    currentSock.ev.on('messages.upsert', ({ messages = [], type }) => {
      if (currentSock !== activeSession.sock) return;
      if (DEBUG_RECEIVE) {
        for (const m of messages) {
          const text = (getMessageContent(m) || '').slice(0, 30);
          const stub = m.messageStubType ? ` stub ${m.messageStubType} ${m.messageStubParameters?.[0] || ''}` : '';
          logger.info(`Recepción ${type}: ${m.key?.remoteJid}${stub} "${text}"`);
        }
      }
      for (const message of messages) rememberSoundSticker(message);
      if (type === 'notify') return handleCommandBatch(messages, session);
      if (type === 'append') return handleCommandBatch(messages, session, session.startedAt - STARTUP_GRACE_S,true);
    });

    const observeExisting=(chats=[],messages=[])=>{
      if(currentSock!==activeSession.sock||getSetting('private')===false)return;
      const rows=recentChatCandidates(chats,messages,currentSock).filter(row=>{
        const key=row.ids[0],last=session.existingSeen.get(key);
        if(last&&Date.now()-last<15*60_000)return false;
        session.existingSeen.delete(key);session.existingSeen.set(key,Date.now());
        while(session.existingSeen.size>200)session.existingSeen.delete(session.existingSeen.keys().next().value);
        return true;
      });
      if(rows.length&&typeof recordExistingConversations==='function')void recordExistingConversations(rows).then(ok=>{if(!ok)for(const row of rows)session.existingSeen.delete(row.ids[0]);}).catch(()=>{
        for(const row of rows)session.existingSeen.delete(row.ids[0]);
        logger.warn('[Estadísticas] No se confirmaron metadatos de chats existentes.');
      });
    };
    currentSock.ev.on('chats.upsert',chats=>observeExisting(chats));
    currentSock.ev.on('chats.update',chats=>observeExisting(chats));
    currentSock.ev.on('messaging-history.set', ({ chats, messages, contacts, syncType }) => {
      if (currentSock !== activeSession.sock) return;
      session.contactNames.observe(contacts);
      const { INITIAL_BOOTSTRAP, RECENT } = proto.HistorySync.HistorySyncType;
      if (syncType !== INITIAL_BOOTSTRAP && syncType !== RECENT) return;
      observeExisting(chats,messages);
      if(getSetting('private')!==false&&typeof memoryToken==='function')void session.syncedContext.observe(messages,currentSock,{memoryToken}).catch(()=>logger.warn('[NWA] Contexto reciente de WhatsApp no disponible.'));
      // Baileys puede entregar un mensaje nuevo solo en el historial si coincide con un upsert en el búfer.
      const since = Math.max(session.startedAt, Math.floor(Date.now() / 1000) - STARTUP_GRACE_S);
      return handleCommandBatch(messages, session, since);
    });
  } catch (error) {
    logger.error(`No se pudo iniciar la conexión: ${error?.stack || error}`);
    scheduleReconnect();
  } finally {
    connectionInProgress = false;
  }
}

process.on('unhandledRejection', (r) => logger.error(`Unhandled Rejection: ${r?.stack || r}`));
process.on('uncaughtException', (e) => logger.error(`Uncaught Exception: ${e?.stack || e}`));

installExitFlush();

printBanner().finally(async () => {
  logger.info('[Inicio] Preparando Firebase, WhatsApp y servicios de Nexus.');
  try {
    await initializeFirebase();
    startHeartbeat({getDb:async()=>(await initializeFirebase()).rtdb,logger,canNotify:async()=>!!(activeSession.connected&&await adminGroup.destination(activeSession.sock)),notify:async text=>{
      const session=activeSession;
      if(!session?.connected||!session.sock)throw new Error('WhatsApp desconectado');
      const sent=await adminGroup.send(session.sock,{text});
      if(sent?.key?.id&&sent.key.remoteJid)rememberAssistantReply(sent.key.remoteJid,sent.key.id,'text');
      if(!sent?.key?.id)throw new Error('Aviso sin confirmación');
    }});
    reminderService.start();
    logger.info('[Servicios] Recordatorios iniciados | salud interna: 5 min | aviso al registro: 5 h.');
    connectToWhatsApp();
    checkProviders(logger).catch(() => logger.warn('[IA] Diagnóstico de acceso no disponible.'));
  } catch (error) {
    logger.error(`No se pudo iniciar Nexus Assistant: ${error.message}`);
    process.exitCode = 1;
  }
});
