'use strict';

const { FieldValue } = require('@google-cloud/firestore');
const { createFirebaseClients } = require('./firebase-clients');
const logger = require('../utils/logger');
const crypto = require('crypto');
const {aggregate:aggregateOwnerConversations,valid:validOwnerConversationId,mergeRecentChats}=require('./owner-conversations');
const config = require('../config');

let rtdb;
let firestore;
let initPromise;

// Cache local para evitar lecturas repetidas de Realtime Database en cada mensaje.
const STATE_CACHE_MS = 30_000;
const HISTORY_LIMIT = 32;
let chatbotModeCache = null;
let stateWriteQueue = Promise.resolve();
function serializeState(fn) {
  const operation=stateWriteQueue.catch(()=>{}).then(fn);
  stateWriteQueue=operation;
  return operation;
}
const mutedChatsCache = new Map();
function boundMutedCache(){if(mutedChatsCache.size>1000)mutedChatsCache.delete(mutedChatsCache.keys().next().value);}
const privacyCache = new Map();
const spamPauseCache=new Map();
let globalMemoryVersion=0;
const chatMemoryVersions=new Map();

function parseServiceAccount() {
  const serviceAccount = config.FIREBASE?.SERVICE_ACCOUNT;
  if (!serviceAccount || !serviceAccount.project_id || !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error('Faltan credenciales de Firebase. Revisa FIREBASE.SERVICE_ACCOUNT en config.js.');
  }
  return serviceAccount;
}

async function initializeFirebase() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const databaseURL = config.FIREBASE?.DATABASE_URL;
    if (!databaseURL) throw new Error('FIREBASE_DATABASE_URL es obligatorio para Realtime Database.');
    const serviceAccount = parseServiceAccount();
    ({ rtdb, firestore } = createFirebaseClients(serviceAccount, databaseURL));
    logger.info('[Firebase] Clientes de Realtime Database y Firestore preparados con JWT.');
    return { rtdb, firestore };
  })().catch((error) => {
    initPromise = null;
    throw error;
  });
  return initPromise;
}

function requireReady() {
  if (!rtdb || !firestore) throw new Error('Firebase aún no está inicializado.');
}

const safeKey = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

async function isOwnerMuted(chatId) {
  requireReady();
  const key = safeKey(chatId);
  const cached = mutedChatsCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const version=chatMemoryVersions.get(key)||0;
  const snap = await rtdb.ref(`nexus/mutedChats/${key}`).get();
  if(version!==(chatMemoryVersions.get(key)||0)&&mutedChatsCache.has(key))return mutedChatsCache.get(key).value;
  const value = snap.exists() && snap.val() === true;
  mutedChatsCache.set(key, { value, expiresAt: Date.now() + STATE_CACHE_MS });
  boundMutedCache();
  return value;
}
async function isPrivacyOptOut(chatId){
  requireReady();
  const key=safeKey(chatId);
  const cached=privacyCache.get(key);
  if(cached&&cached.expiresAt>Date.now())return cached.value;
  const version=chatMemoryVersions.get(key)||0;
  const snap=await rtdb.ref('nexus/chatbot/privacy/'+key).get();
  if(version!==(chatMemoryVersions.get(key)||0)&&privacyCache.has(key))return privacyCache.get(key).value;
  const value=snap.exists()&&snap.val()===true;
  privacyCache.set(key,{value,expiresAt:Date.now()+STATE_CACHE_MS});
  if(privacyCache.size>1000)privacyCache.delete(privacyCache.keys().next().value);
  return value;
}
async function isChatMuted(chatId){
  const muted=await isOwnerMuted(chatId);
  return muted||await isPrivacyOptOut(chatId)||await isSpamPaused(chatId);
}
async function isManualInvocationPaused(chatId){
  return isChatMuted(chatId);
}
async function isSpamPaused(chatId){
  const key=safeKey(chatId),now=Date.now();
  const cached=spamPauseCache.get(key);
  if(cached&&cached.expiresAt>now)return cached.until>now;
  const version=chatMemoryVersions.get(key)||0;
  const until=Number((await rtdb.ref('nexus/chatbot/spamPause/'+key).get()).val())||0;
  if(version!==(chatMemoryVersions.get(key)||0)&&spamPauseCache.has(key))return spamPauseCache.get(key).until>Date.now();
  spamPauseCache.set(key,{until,expiresAt:now+STATE_CACHE_MS});
  if(spamPauseCache.size>1000)spamPauseCache.delete(spamPauseCache.keys().next().value);
  return until>now;
}
async function pauseSpamChats(ids,until){
  requireReady();
  if(!Array.isArray(ids)||ids.length<1||ids.length>3||!ids.every(validOwnerConversationId)||!Number.isFinite(until)||until<=Date.now())return false;
  return serializeState(async()=>{
    if(await getChatbotMode({awaitWrites:false})==='off')return false;
    for(const id of ids)if(await isPrivacyOptOut(id)||await isOwnerMuted(id)||await isSpamPaused(id))return false;
    for(const id of ids){
      const key=safeKey(id);
      await rtdb.ref('nexus/chatbot/spamPause/'+key).set(until);
      spamPauseCache.set(key,{until,expiresAt:Date.now()+STATE_CACHE_MS});
      chatMemoryVersions.set(key,(chatMemoryVersions.get(key)||0)+1);
    }
    return true;
  });
}
async function setChatPrivacy(chatId,optOut){
  requireReady();
  if(!/@(?:s\.whatsapp\.net|lid)$/.test(String(chatId||'')))throw new Error('Solo chats privados.');
  const key=safeKey(chatId);
  return serializeState(async()=>{
    const ref=rtdb.ref('nexus/chatbot/privacy/'+key);
    if(optOut)await ref.set(true);
    else await ref.remove();
    privacyCache.set(key,{value:!!optOut,expiresAt:Date.now()+STATE_CACHE_MS});
    chatMemoryVersions.set(key,(chatMemoryVersions.get(key)||0)+1);
  });
}
async function setChatMuted(chatId, muted, contact) {
  requireReady();
  const key = safeKey(chatId);
  return serializeState(async()=>{
    const updates = {
      ['mutedChats/' + key]: muted ? true : null,
    };
    const jid = String(chatId).replace(/:\d+@/, '@');
    if (muted && /^\d+@(?:s\.whatsapp\.net|lid)$/.test(jid)) {
      updates['mutedContactDetails/' + key] = {
        jid,
        phone: /^\d{7,15}$/.test(contact?.phone || '') ? contact.phone : '',
        name: typeof contact?.name === 'string' ? contact.name.slice(0, 80) : '',
      };
    }
    if (!muted) {
      updates['mutedContactDetails/' + key] = null;
      updates['chatbot/spamPause/' + key] = null;
    }
    await rtdb.ref('nexus').update(updates);
    if (!muted) spamPauseCache.set(key, {until:0,expiresAt:Date.now()+STATE_CACHE_MS});
    mutedChatsCache.set(key, { value: !!muted, expiresAt: Date.now() + STATE_CACHE_MS });
    boundMutedCache();
    chatMemoryVersions.set(key,(chatMemoryVersions.get(key)||0)+1);
    return true;
  });
}
async function getMutedChatEntries() {
  requireReady();
  await stateWriteQueue.catch(() => {});
  const [muted, details] = await Promise.all([
    rtdb.ref('nexus/mutedChats').get(),
    rtdb.ref('nexus/mutedContactDetails').get(),
  ]);
  const metadata = details.val() || {};
  return Object.entries(muted.val() || {}).filter(([key, active]) => active === true && /^[a-f0-9]{64}$/.test(key))
    .map(([key]) => {
      const record = metadata[key];
      return record && typeof record.jid === 'string' && /^\d+@(?:s\.whatsapp\.net|lid)$/.test(record.jid)
        ? { key, jid: record.jid, name: record.name, phone: record.phone } : { key };
    });
}
// 'off-voice' conserva la preferencia de voz en el mismo registro global.
async function readChatbotState(awaitWrites) {
  requireReady();
  if (awaitWrites) await stateWriteQueue.catch(() => {});
  if (chatbotModeCache && chatbotModeCache.expiresAt > Date.now()) return chatbotModeCache;
  const version = globalMemoryVersion;
  const snap = await rtdb.ref('nexus/chatbot/enabled/global').get();
  if (version !== globalMemoryVersion && chatbotModeCache) return chatbotModeCache;
  const raw = snap.val();
  const value = raw === 'voice' ? 'voice' : raw === true || raw === 'text' ? 'text' : 'off';
  const resume = raw === 'voice' || raw === 'off-voice' ? 'voice' : 'text';
  chatbotModeCache = { value, resume, expiresAt: Date.now() + STATE_CACHE_MS };
  return chatbotModeCache;
}
async function getChatbotMode({awaitWrites=true}={}) {
  return (await readChatbotState(awaitWrites)).value;
}
async function setChatbotMode(mode) {
  requireReady();
  if (!['on', 'text', 'voice', 'off', 'voice-off'].includes(mode)) throw new Error('Modo no válido.');
  // Serializar lectura y escritura conserva el último modo aunque lleguen comandos juntos.
  return serializeState(async () => {
    const current = ['on', 'off', 'voice-off'].includes(mode) ? await readChatbotState(false) : null;
    const value = mode === 'on' ? current.resume : mode === 'voice-off' ? (current.value === 'off' ? 'off' : 'text') : mode;
    const resume = mode === 'off' ? current.resume : value === 'voice' ? 'voice' : 'text';
    const ref = rtdb.ref('nexus/chatbot/enabled/global');
    if (value === 'off' && resume === 'text') await ref.remove();
    else await ref.set(value === 'off' ? 'off-voice' : value === 'text' ? true : 'voice');
    chatbotModeCache = { value, resume, expiresAt: Date.now() + STATE_CACHE_MS };
    globalMemoryVersion++;
    return value;
  });
}
async function isChatbotEnabled() {
  return (await getChatbotMode()) !== 'off';
}
async function setChatbotEnabled(enabled) {
  return setChatbotMode(enabled ? 'on' : 'off');
}
async function memoryAllowed(chatId,{awaitWrites=true}={}) {
  if (!/@(?:s\.whatsapp\.net|lid)$/.test(String(chatId||''))) return false;
  return (await getChatbotMode({awaitWrites}))!=='off' && !await isChatMuted(chatId);
}
function memoryVersion(chatId){return globalMemoryVersion+':'+(chatMemoryVersions.get(safeKey(chatId))||0);}
async function memoryToken(chatId){
  if(!await memoryAllowed(chatId))return null;
  return memoryVersion(chatId);
}
async function getHistory(chatId, senderId) {
  requireReady();
  if(!await memoryAllowed(chatId))return [];
  const id = safeKey(`${chatId}:${senderId}`);
  const snap = await firestore.collection('nexus_conversations').doc(id).get();
  const history = snap.exists ? snap.get('messages') : [];
  return Array.isArray(history) ? history.slice(-HISTORY_LIMIT).filter(x=>x&&['user','assistant'].includes(x.role)&&typeof x.content==='string') : [];
}
async function saveHistory(chatId, senderId, messages, token) {
  requireReady();
  return serializeState(async()=>{
    // Guardar y cambiar el modo comparten cola: después del ACK de mute/off no se guarda.
    if(!await memoryAllowed(chatId,{awaitWrites:false})||(token!==undefined&&token!==memoryVersion(chatId)))return false;
    const id = safeKey(`${chatId}:${senderId}`);
    await firestore.collection('nexus_conversations').doc(id).set({
      messages: messages.slice(-HISTORY_LIMIT),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return true;
  });
}
async function getChatbotSettings(chatId) {
  requireReady();
  const snap = await rtdb.ref(`nexus/chatbot/settings/${safeKey(chatId)}`).get();
  return snap.exists() ? snap.val() : {};
}
async function setChatbotSetting(chatId, key, value) {
  requireReady();
  if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(String(key))) throw new Error('Clave de configuración no permitida.');
  await rtdb.ref(`nexus/chatbot/settings/${safeKey(chatId)}/${key}`).set(value);
}

// Identificadores técnicos de respuestas del bot, no contenido ni historial de chat.
const PROOF_TTL=48*3600_000;
async function recordBotReply(chatId,id,type='text',country=null){
  requireReady();
  if(!/^\d+(?:-\d+)?@(?:g\.us|s\.whatsapp\.net|lid)$/.test(String(chatId||''))||typeof id!=='string'||!id||id.length>180)return;
  const now=Date.now(),key=safeKey(id);
  await rtdb.ref('nexus/admin/botReplyProof/'+safeKey(chatId)).transaction(old=>{
    const rows=Object.entries(old||{}).filter(([,v])=>Number.isFinite(v?.at)&&now-v.at<PROOF_TTL);
    const result=Object.fromEntries(rows.sort((a,b)=>a[1].at-b[1].at).slice(-99));
    result[key]={at:now,type:['text','contact'].includes(type)?type:'other',...(type==='contact'&&/^[A-Z]{2}$/.test(country||'')?{country}:{})};
    return result;
  });
}
async function hasBotReplyProof(chatId,id,operation='recall'){
  requireReady();
  if(typeof id!=='string'||!id||id.length>180)return false;
  const snap=await rtdb.ref('nexus/admin/botReplyProof/'+safeKey(chatId)+'/'+safeKey(id)).get();
  const row=snap.val();
  return !!row&&Number.isFinite(row.at)&&Date.now()-row.at<PROOF_TTL&&(operation!=='edit'||row.type==='text')&&(operation!=='contact'||row.type==='contact')&&(!operation.startsWith('contact:')||(row.type==='contact'&&row.country===operation.slice(8)));
}
async function recordOwnerActivity(timestamp) {
  requireReady();
  if (!Number.isFinite(timestamp) || timestamp <= 0) return;
  await rtdb.ref('nexus/ownerActivity/lastMessageAt').transaction(current =>
    Math.max(Number(current) || 0, timestamp));
}
async function getOwnerLabel(jid){
  requireReady();
  const key=String(jid||'').replace(/:\d+@/,'@');
  if(!/^\d+@(?:lid|s\.whatsapp\.net)$/.test(key))return null;
  const snap=await rtdb.ref('nexus/admin/labels/'+safeKey(key)).get();
  const label=snap.val()?.label;
  return typeof label==='string'&&/^[\p{L}\p{M}\p{N} .,'’()_-]{1,80}$/u.test(label)?label:null;
}
async function setOwnerLabel(jid,label){
  requireReady();
  const key=String(jid||'').replace(/:\d+@/,'@');
  if(!/^\d+@(?:lid|s\.whatsapp\.net)$/.test(key)||typeof label!=='string'||!/^[\p{L}\p{M}\p{N} .,'’()_-]{1,80}$/u.test(label))throw Error('Etiqueta no válida');
  await rtdb.ref('nexus/admin/labels/'+safeKey(key)).set({label,updatedAt:Date.now()});
}
// Estadísticas del propietario, aisladas del historial y proveedores de IA.
async function recordOwnerConversation(event){
  requireReady();
  if(!event||!Array.isArray(event.ids)||!event.ids.length||event.ids.length>2||!event.ids.every(validOwnerConversationId))return false;
  return serializeState(async()=>{
    if(await getChatbotMode({awaitWrites:false})==='off')return false;
    for(const id of event.ids)if(await isChatMuted(id))return false;
    const r=await rtdb.ref('nexus/admin/ownerConversationStats').transaction(old=>aggregateOwnerConversations(old,event));
    return !!r.committed;
  });
}
async function recordExistingConversations(rows){
  requireReady();
  return serializeState(async()=>{
    if(await getChatbotMode({awaitWrites:false})==='off')return false;
    const allowed=[];
    const candidates=(rows||[]).slice(0,30).filter(row=>row.ids?.length&&row.ids.length<=2&&row.ids.every(validOwnerConversationId)&&Number.isFinite(row.lastAt));
    for(let i=0;i<candidates.length;i+=5){
      const batch=await Promise.all(candidates.slice(i,i+5).map(async row=>(await Promise.all(row.ids.map(id=>isChatMuted(id)))).some(Boolean)?null:row));
      allowed.push(...batch.filter(Boolean));
    }
    if(!allowed.length)return false;
    const result=await rtdb.ref('nexus/admin/existingConversations').transaction(old=>mergeRecentChats(old,allowed));
    return !!result.committed;
  });
}
async function getExistingConversations(){
  requireReady();
  await stateWriteQueue.catch(()=>{});
  return (await rtdb.ref('nexus/admin/existingConversations').get()).val()||{};
}
async function getOwnerConversationStats(){
  requireReady();
  await stateWriteQueue.catch(()=>{});
  return (await rtdb.ref('nexus/admin/ownerConversationStats').get()).val()||{};
}
async function getCallRejectMode(){
  requireReady();return (await rtdb.ref('nexus/admin/calls/reject').get()).val()===true;
}
async function setCallRejectMode(value){
  requireReady();await rtdb.ref('nexus/admin/calls/reject').set(value===true);
}
async function getOwnerActivity() {
  requireReady();
  const snap = await rtdb.ref('nexus/ownerActivity/lastMessageAt').get();
  return Number(snap.val()) || null;
}

module.exports = {
  getCallRejectMode, setCallRejectMode, recordOwnerActivity, getOwnerActivity, recordOwnerConversation, getOwnerConversationStats, recordExistingConversations, getExistingConversations, getOwnerLabel, setOwnerLabel, recordBotReply, hasBotReplyProof, memoryAllowed, memoryToken,
  initializeFirebase, isChatMuted, isManualInvocationPaused, isSpamPaused, pauseSpamChats, isOwnerMuted, isPrivacyOptOut, setChatPrivacy, setChatMuted, getMutedChatEntries,
  isChatbotEnabled, setChatbotEnabled, getChatbotMode, setChatbotMode, getHistory, saveHistory,
  getChatbotSettings, setChatbotSetting, HISTORY_LIMIT,
};
