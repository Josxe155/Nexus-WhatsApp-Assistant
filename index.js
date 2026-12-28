'use strict';

require('./utils/quietSignal').installQuietSignal();
const logger = require('./utils/logger');
const { getMessageContent, unwrapMessage, dualUploadParentId } = require('./utils/common');
const { getSetting } = require('./config/settings');
const { createSyncedContext } = require('./services/owner-conversations');
const { createCallPolicy } = require('./services/call-policy');
const { createSpamProtection } = require('./services/spam-protection');
const { createReminderService } = require('./services/reminders');
const { notifyOwner:baseNotifyOwner, createOwnAudit } = require('./services/own-message-audit');
const { createAdminGroup } = require('./services/admin-group');
const { createContactNames } = require('./services/contact-names');
const { startHeartbeat } = require('./services/health');
const { checkProviders } = require('./services/provider-status');
const { initializeFirebase, isChatMuted, isChatbotEnabled, recordBotReply, hasBotReplyProof, getCallRejectMode, setCallRejectMode } = require('./services/firebase');
const { printBanner } = require('./utils/banner');
const { installExitFlush } = require('./utils/keyWriteBehind');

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

const state = { session: newCommandSession() };
const adminGroup=createAdminGroup({getDb:async()=>(await initializeFirebase()).rtdb,logger});
const resolveOwnerDestination=sock=>adminGroup.destination(sock);
const callPolicy=createCallPolicy({getMode:getCallRejectMode,setMode:setCallRejectMode,logger});
const spamProtection=createSpamProtection();
const sendOwnerNotice=(sock,content,jid)=>adminGroup.send(sock,content,jid);
const notifyOwner=(sock,event)=>baseNotifyOwner(sock,event,resolveOwnerDestination,rememberAssistantReply,sendOwnerNotice);
const ownAudit=createOwnAudit({notify:notifyOwner});
async function reminderDestination(sock,chatId){
  if(chatId.endsWith('@g.us'))return await adminGroup.authorized(sock,chatId)?chatId:null;
  if(adminGroup.isSelf(sock,chatId))return adminGroup.destination(sock);
  return chatId;
}
const reminderService=createReminderService({
  getDb:async()=>(await initializeFirebase()).rtdb,
  canDeliver:async chatId=>{
    const session=state.session;
    if(!session.connected||!session.sock)return false;
    const dest=await reminderDestination(session.sock,chatId);
    if(!dest)return false;
    if(dest.endsWith('@g.us'))return true;
    return getSetting('private')!==false&&await isChatbotEnabled()&&!await isChatMuted(chatId);
  },
  send:async(chatId,content)=>{
    const session=state.session;
    if(!session.connected||!session.sock)throw Error('Entrega no disponible.');
    const dest=await reminderDestination(session.sock,chatId);
    if(!dest||session!==state.session||!session.connected)throw Error('Conexión no disponible.');
    if(!dest.endsWith('@g.us')&&(getSetting('private')===false||!await isChatbotEnabled()||await isChatMuted(chatId)))throw Error('Entrega pausada.');
    const sent=dest.endsWith('@g.us')?await adminGroup.send(session.sock,content,dest):await session.sock.sendMessage(dest,content);
    if(!sent?.key?.id)throw Error('Entrega no confirmada.');
    rememberAssistantReply(dest,sent.key.id,'text');
    return sent;
  },
  logger,
});

async function withConnectedSocket(session, run) {
  while (session === state.session && !session.connected) {
    if (!session.waiting) {
      let wake;
      const promise = new Promise(resolve => { wake = resolve; });
      session.waiting = { promise, wake };
    }
    await session.waiting.promise;
  }
  if (session === state.session) return run(session.sock);
}

function wakeSession(session) {
  session.waiting?.wake();
  session.waiting = null;
}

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

const { applyMessagePolicy, handleAdminGroup } = require('./runtime/administration')({
  state, adminGroup, callPolicy, reminderService, notifyOwner, rememberAssistantReply,
  canRecallStored, canRecall, firstTime
});
const { handleCommandBatch } = require('./runtime/messages')({
  state, adminGroup, callPolicy, reminderService, resolveOwnerDestination, sendOwnerNotice, notifyOwner,
  ownAudit, spamProtection, rememberAssistantReply, rememberSent, canRecallStored, canRecall,
  sentIds, isNexusQuote, withConnectedSocket, firstTime, applyMessagePolicy, handleAdminGroup
});
const { attachReceiver } = require('./runtime/receiver')({
  state, handleCommandBatch
});
const { connectToWhatsApp } = require('./runtime/connection')({
  state, adminGroup, callPolicy, rememberAssistantReply, trackSentMessages, newCommandSession,
  withConnectedSocket, wakeSession, attachReceiver
});

process.on('unhandledRejection', (r) => logger.error(`Unhandled Rejection: ${r?.stack || r}`));
process.on('uncaughtException', (e) => logger.error(`Uncaught Exception: ${e?.stack || e}`));

installExitFlush();

printBanner().finally(async () => {
  logger.info('[Inicio] Preparando Firebase, WhatsApp y servicios de Nexus.');
  try {
    // Firebase se comprueba desde los servicios que lo requieren. WhatsApp y los stickers
    // pueden iniciar aunque el estado de Nexus aún no esté disponible.
    startHeartbeat({getDb:async()=>(await initializeFirebase()).rtdb,checkFirestore:async()=>(await initializeFirebase()).firestore.doc('nexus_health/probe').get(),logger,canNotify:async()=>!!(state.session.connected&&await adminGroup.destination(state.session.sock)),notify:async text=>{
      const session=state.session;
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
