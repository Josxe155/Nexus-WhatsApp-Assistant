'use strict';

const logger = require('../utils/logger');
const { getSetting } = require('../config/settings');
const { recentChatCandidates } = require('../services/owner-conversations');
const { recordExistingConversations, memoryToken } = require('../services/firebase');
const { rememberSoundSticker } = require('../utils/soundSticker');

module.exports = function createReceiver({
  state, handleCommandBatch
}) {
  function attachReceiver(currentSock, session, proto, debug) {
    const STARTUP_GRACE_S = 120;
    currentSock.ev.on('contacts.upsert', contacts=>{if(currentSock===state.session.sock)session.contactNames.observe(contacts);});
    currentSock.ev.on('contacts.update', contacts=>{if(currentSock===state.session.sock)session.contactNames.observe(contacts);});
    currentSock.ev.on('messages.upsert', ({ messages = [], type }) => {
      if (currentSock !== state.session.sock) return;
      if (debug) logger.info(`Recepción ${type}: ${messages.length} mensaje(s)`);
      for (const message of messages) rememberSoundSticker(message);
      if (type === 'notify') return handleCommandBatch(messages, session);
      if (type === 'append') return handleCommandBatch(messages, session, session.startedAt - STARTUP_GRACE_S,true);
    });

    const observeExisting=(chats=[],messages=[])=>{
      if(currentSock!==state.session.sock||getSetting('private')===false)return;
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
      if (currentSock !== state.session.sock) return;
      session.contactNames.observe(contacts);
      const { INITIAL_BOOTSTRAP, RECENT } = proto.HistorySync.HistorySyncType;
      if (syncType !== INITIAL_BOOTSTRAP && syncType !== RECENT) return;
      observeExisting(chats,messages);
      if(getSetting('private')!==false&&typeof memoryToken==='function')void session.syncedContext.observe(messages,currentSock,{memoryToken}).catch(()=>logger.warn('[NWA] Contexto reciente de WhatsApp no disponible.'));
      // Baileys puede entregar un mensaje nuevo solo en el historial si coincide con un upsert en el búfer.
      const since = Math.max(session.startedAt, Math.floor(Date.now() / 1000) - STARTUP_GRACE_S);
      return handleCommandBatch(messages, session, since);
    });
  }

  return { attachReceiver };
};
