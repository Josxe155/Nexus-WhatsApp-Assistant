'use strict';

const { sendReaction } = require('../utils/common');
const { activationWithMuted, muteContact } = require('../services/muted-contacts');
const logger = require('../utils/logger');
const { classifyOwnerStats, formatOwnerStats } = require('../services/owner-conversations');
const { classifyCallPolicy, classifyMessagePolicy } = require('../services/call-policy');
const { parseContactIntent, isContactConfirmation, handleContactApproval } = require('../services/contact-approval');
const { parseAction, executeAction } = require('../services/chat-actions');
const { isReminderRequest } = require('../services/reminders');
const { cleanOutput, formatWhatsAppText } = require('../services/own-message-audit');
const { parseLabel } = require('../services/owner-labels');
const { snapshot:healthSnapshot } = require('../services/health');
const { isChatMuted, getChatbotMode, setChatbotMode, setChatMuted, setOwnerLabel, getOwnerLabel, getOwnerConversationStats, getExistingConversations, getMutedChatEntries } = require('../services/firebase');
const { updateAssistantProfileStatus, readAssistantProfileStatus } = require('../utils/profileStatus');

module.exports = function createAdministration({
  state, adminGroup, callPolicy, reminderService, notifyOwner, rememberAssistantReply,
  canRecallStored, canRecall, firstTime
}) {
  // Controles de mensajes de lenguaje natural, exclusivamente para el propietario verificado.
  async function applyMessagePolicy(action,sock,message,{group=false,contacts}={}){
   const jid=message.key.remoteJid;
   if(action==='status'){
    const mode=await getChatbotMode();
    return '💬 Respuestas automáticas: '+(mode==='off'?'apagadas':mode==='voice'?'solo voz':'solo texto')+'.'+(!group?' Este chat: '+(await isChatMuted(jid)?'silenciado':'habilitado')+'.':'')+' No modifica las notificaciones de WhatsApp.';
   }
   if(action==='mute'||action==='unmute'){
    if(group)return 'Para silenciar un chat concreto, escribe @Nexus silencia este chat dentro del chat privado correspondiente.';
    if(await setChatMuted(jid,action==='mute',action==='mute'?muteContact(message.key,contacts):undefined)===false)return 'No pude confirmar el cambio de silencio.';
    const name=jid;return action==='mute'?'🔇 Respuestas y memoria automáticas pausadas en '+name+'. También se pausa la invocación manual @Nexus.':'🔊 Silencio del propietario retirado en '+name+'. Se respeta el modo global y la privacidad del chat.';
   }
   const mode=await setChatbotMode(action);
   await updateAssistantProfileStatus(sock,mode!=='off',logger,true);
   return '💬 Respuestas automáticas de Nexus: '+(mode==='off'?'desactivadas. @Nexus sigue disponible.':mode==='voice'?'activadas, solo audio.':'activadas, solo texto.')+' No cambia las llamadas ni las notificaciones del teléfono.';
  }

  // Ruta administrativa exclusiva: nunca invoca proveedores de IA ni almacena contexto de grupos.
  async function handleAdminGroup(message,session,body,live,plugin){
    const jid=message.key.remoteJid,sock=session.sock;
    if(!live||!message.key.fromMe||!sock||session!==state.session)return false;
    const command=body.trim().toLowerCase();
    const registration=command==='#registro';
    const stats=classifyOwnerStats(body);
    const calls=classifyCallPolicy(body);
    const messagesMode=classifyMessagePolicy(body);
    const labelCommand=/^#etiqueta(?:\s|$)/i.test(body);
    const voiceControl = /^#(?:voz|tts)\s+(on|off)$/.exec(command);
    const globalControl = command === '#on' || command === '#off' || !!voiceControl;
    const known=globalControl||['#estado','#diagnostico','#perfil','#bio','#on','#off','#voz on','#voz off','#ayudaregistro','#help','#ayuda','#verificarowner'].includes(command);
    const action=parseAction(body);
    const contact=!!parseContactIntent(body)||isContactConfirmation({message,text:body,sock,chatId:jid,adminAuthorized:true});
    if(!plugin?.ownerOnly&&!registration&&!labelCommand&&!known&&!contact&&!action&&!stats&&!calls&&!messagesMode&&!isReminderRequest(body))return false;
    if(!firstTime(message,session.handledIds))return true;
    // Reservar en el orden de llegada antes de consultar metadatos de red.
    const operation=session.adminQueue.catch(()=>{}).then(async()=>{
    if(session!==state.session||!session.connected)return true;
    if(registration){
      if(!await adminGroup.register(sock,message))return true;
      try{await reminderService.transferOwnerReminders([sock.user?.id,sock.user?.lid],jid);}catch{logger.warn('[NWA] Migración de recordatorios sin confirmar.');}
      await adminGroup.send(sock,{text:'✅ *Nexus* Registro privado vinculado. Los avisos administrativos y los recordatorios personales llegarán aquí. Los demás grupos siguen sin IA.'},jid);
      return true;
    }
    if(!await adminGroup.authorized(sock,jid))return true;
    const reply=async (text, {failed=false}={})=>{
      if (failed && command.startsWith('#')) await sendReaction(sock, message, '⚠️');
      const sent=await adminGroup.send(sock,{text:formatWhatsAppText(cleanOutput('*Nexus* '+text))},jid,{quoted:message});
      rememberAssistantReply(jid,sent.key.id,'text');return sent;
    };
    // Los ajustes de stickers también se administran en el registro verificado.
    if (plugin?.ownerOnly) {
      await plugin.handler(message, sock, reply, true, body, true);
      return true;
    }
    if(calls){
      try{await reply(await callPolicy.command(calls));}catch{await reply('No pude confirmar el estado de las llamadas en Firebase.',{failed:true});}
      return true;
    }
    if(messagesMode){
      try{await reply(await applyMessagePolicy(messagesMode,sock,message,{group:true}));}catch{await reply('No pude confirmar el estado de los mensajes en Firebase.',{failed:true});}
      return true;
    }
    if(stats){
      try{
        await session.statsQueue.catch(()=>{});
        const rows=await getOwnerConversationStats();
        let existingRows={};try{if(typeof getExistingConversations==='function')existingRows=await getExistingConversations();}catch{logger.warn('[Estadísticas] No se pudieron consultar chats existentes.');}
        await reply(await formatOwnerStats(rows,{existingRows,lookup:(...ids)=>session.contactNames.lookup(...ids),label:getOwnerLabel,allowed:async ids=>{for(const id of ids)if(await isChatMuted(id))return false;return true;}}));
      }catch{await reply('No pude consultar las estadísticas en Firebase.',{failed:true});}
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
    if(globalControl){
      const choice = voiceControl?.[1];
      const target = choice ? (choice === 'on' ? 'voice' : 'voice-off') : command.slice(1);
      const mode = await setChatbotMode(target);
      await updateAssistantProfileStatus(sock,mode!=='off',logger,true);
      await sendReaction(sock, message, '✅');
      if (command === '#on') {
        try {
          await reply(await activationWithMuted(mode, getMutedChatEntries, session.contactNames));
        } catch {
          logger.warn('[NWA] Nexus está activo. No se pudo enviar el mensaje de confirmación.');
        }
      }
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
    }).catch(async error => {
      logger.error('[NWA] Falló un comando del registro administrativo.', error);
      if (session === state.session && session.connected && command.startsWith('#')) await sendReaction(sock, message, globalControl ? '❌' : '⚠️');
      return true;
    });
    session.adminQueue=operation;
    return operation;
  }

  return { applyMessagePolicy, handleAdminGroup };
};
