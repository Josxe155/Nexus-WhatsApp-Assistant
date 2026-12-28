'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function loadAssistant(state, ai = {}, profile = {}) {
  const file = path.resolve(__dirname, '../plugins/assistant.js');
  const localRequire = createRequire(file);
  const module = { exports: {} };
  const compile = vm.compileFunction(fs.readFileSync(file, 'utf8'), ['require', 'module', '__dirname'], { filename: file });
  compile((id) => {
    if (id === '../services/firebase') return {isChatMuted:async()=>false,isPrivacyOptOut:async()=>false,setChatPrivacy:async()=>{},...state,getChatbotMode:state.getChatbotMode || (async()=>await state.isChatbotEnabled()?'text':'off')};
    if (id === '../services/call-policy') return {...localRequire(id),isExemptContact:jid=>jid==='777777777@s.whatsapp.net'||jid==='777@lid'};
    if (id === '../services/owner-messenger') return { handleOwnerRequest:async()=>null };
    if (id === '../services/voice') return { sendVoiceReply: ai.sendVoiceReply || (async () => false) };
    if (id === '../services/nwa-chatbot') return { hasMedia: m => !!m.message?.imageMessage, respond: async (chat, sender, msg, _sock, prompt, batch) => ai.askText ? ai.askText(chat, sender, prompt, msg, batch) : 'respuesta IA' };
    if (id === '../utils/profileStatus') return { LABELS:{on:'activado',off:'desactivado'}, readAssistantProfileStatus:async()=>{profile.reads=(profile.reads||0)+1;return {available:true,status:'activado'};}, updateAssistantProfileStatus: async (_sock, enabled) => { profile.calls?.push(enabled); return true; } };
    return localRequire(id);
  }, module, path.dirname(file));
  return module.exports;
}

function ctx(body, remoteJid = '100@s.whatsapp.net', owner = true) {
  const message = { key: { remoteJid, participant: remoteJid, id: 'test' }, message: {} };
  const replies = [];
  const socketCalls = [];
  const socket = { sendMessage: async (jid, content) => { socketCalls.push({ jid, content }); return {}; } };
  return {
    message, replies, socketCalls,
    run: (plugin) => plugin.handler(message, socket, async (text) => replies.push(text), false, body, owner),
  };
}

test('#on y #off activan y desactivan el chatbot automático global', async () => {
  let enabled = false;
  const changes = [];
  const profile = { calls: [] };
  const plugin = loadAssistant({
    async isChatbotEnabled() { return enabled; },
    async setChatbotEnabled(value) { enabled = value; changes.push(value); return value ? 'voice' : 'off'; },
    async isChatMuted() { return false; },
    async setChatMuted() {},
    async clearHistory() {},
  }, {}, profile);
  const on = ctx('#on');
  await on.run(plugin);
  assert.equal(enabled, true);
  assert.equal(on.replies.length, 1);
  assert.match(on.replies[0], /Último modo activo: 🎙️ \*Voz\*/);
  assert.equal(on.socketCalls[0].content.react.text, '✅');
  const off = ctx('#off');
  await off.run(plugin);
  assert.equal(enabled, false);
  assert.deepEqual(off.replies, []);
  assert.equal(off.socketCalls[0].content.react.text, '✅');
  assert.deepEqual(changes, [true, false]);
  assert.deepEqual(profile.calls, [true, false], 'la biografía debe reflejar cada cambio global');
});

test('#mute y #unmute conservan un estado independiente por chat', async () => {
  const mutedChats = new Set();
  const plugin = loadAssistant({
    async isChatbotEnabled() { return true; },
    async setChatbotEnabled() {},
    async isChatMuted(chatId) { return mutedChats.has(chatId); },
    async setChatMuted(chatId, muted) { if (muted) mutedChats.add(chatId); else mutedChats.delete(chatId); },
    async clearHistory() {},
  });
  const mute = ctx('#mute', '100@s.whatsapp.net');
  await mute.run(plugin);
  assert.equal(mutedChats.has('100@s.whatsapp.net'), true);
  assert.equal(mutedChats.has('200@s.whatsapp.net'), false);
  const unmute = ctx('#unmute', '100@s.whatsapp.net');
  await unmute.run(plugin);
  assert.equal(mutedChats.has('100@s.whatsapp.net'), false);
});

test('#chat no reactiva la IA global apagada', async () => {
  let stateChanges = 0;
  const prompts = [];
  const plugin = loadAssistant({
    async isChatbotEnabled() { return false; },
    async setChatbotEnabled() { stateChanges++; },
    async isChatMuted() { return false; },
    async setChatMuted() {},
    async clearHistory() {},
  }, { async askText(_chat, _sender, prompt) { prompts.push(prompt); return `respuesta a ${prompt}`; } });
  const on = ctx('#chat on');
  await on.run(plugin);
  const off = ctx('#chat off');
  await off.run(plugin);
  assert.equal(stateChanges, 0);
  assert.deepEqual(prompts, []);
  assert.deepEqual(on.replies, []);
  assert.deepEqual(off.replies, []);
});


test('el chatbot responde sin enviar reacciones al mensaje', async () => {
  const plugin = loadAssistant({
    async isChatbotEnabled() { return true; },
    async setChatbotEnabled() {},
    async isChatMuted() { return false; },
    async setChatMuted() {},
    async clearHistory() {},
  });
  const chat = ctx('#chat hola');
  await chat.run(plugin);
  assert.equal(chat.replies.length, 1);
  assert.match(chat.replies[0], /respuesta IA/);
  assert.equal(chat.socketCalls.some(({ content }) => content?.react), false);
});

test('el propietario tampoco puede invocar el chatbot directamente en un grupo', async () => {
  let calls=0;
  const plugin=loadAssistant({isChatbotEnabled:async()=>true},{askText:async()=>{calls++;return 'respuesta'}});
  const group=ctx('#chat hola','grupo@g.us',true);
  await group.run(plugin);
  assert.equal(calls,0);
  assert.deepEqual(group.replies,[]);
});

test('imagen sin caption va a análisis y no devuelve instrucciones de #chat', async()=>{
  const prompts=[];
  const plugin=loadAssistant({isChatbotEnabled:async()=>true},{askText:async(_c,_s,p,msg)=>{prompts.push(p);assert.ok(msg.message.imageMessage);return 'imagen analizada'}});
  const image=ctx('');
  image.message.message={imageMessage:{mimetype:'image/jpeg'}};
  await image.run(plugin);
  assert.deepEqual(prompts,['']);
  assert.deepEqual(image.replies,['imagen analizada']);
});

test('modo solo voz no duplica el texto; solo texto no genera voz', async()=>{
  let mode='voice';const audio=[];
  const plugin=loadAssistant({isChatbotEnabled:async()=>mode!=='off',getChatbotMode:async()=>mode},{sendVoiceReply:async(_s,_m,answer)=>{audio.push(answer);return true;}});
  const a=ctx('#chat hola');await a.run(plugin);
  assert.deepEqual(a.replies,[]);assert.deepEqual(audio,['respuesta IA']);
  mode='text';const b=ctx('#chat hola');await b.run(plugin);
  assert.deepEqual(b.replies,['respuesta IA']);assert.equal(audio.length,1);
});

test('comandos de escritura aplican la instrucción y respetan apagado',async()=>{
 let enabled=true;const received=[];
 const plugin=loadAssistant({isChatbotEnabled:async()=>enabled},{askText:async(_c,_s,p)=>{received.push(p);return 'resultado'}});
 await ctx('#resumir Texto de ejemplo').run(plugin);
 await ctx('#traducir inglés: hola').run(plugin);
 assert.match(received[0],/Resume.*\nTexto de ejemplo/);
 assert.match(received[1],/Traduce.*\ninglés: hola/);
 enabled=false;
 await ctx('#corregir un texto').run(plugin);
 assert.equal(received.length,2);
});

test('@Nexus responde en texto con el modo apagado sin activarlo y respeta mute',async()=>{
 let muted=false;let changes=0;let calls=0;
 const plugin=loadAssistant({isChatbotEnabled:async()=>false,isChatMuted:async()=>muted,setChatbotEnabled:async()=>changes++},{askText:async()=>{calls++;return 'respuesta puntual'}});
 const dm=ctx('@Nexus hola');await dm.run(plugin);assert.equal(dm.replies[0],'respuesta puntual');assert.equal(changes,0);
 muted=true;await ctx('@Nexus hola').run(plugin);assert.equal(calls,1);
});

test('#bio está limitado al propietario y no modifica la biografía',async()=>{
 const profile={calls:[]};
 const plugin=loadAssistant({isChatbotEnabled:async()=>true},{},profile);
 const denied=ctx('#bio','100@s.whatsapp.net',false);await denied.run(plugin);
 assert.match(denied.replies[0],/propietario/);assert.equal(profile.reads,undefined);
 const allowed=ctx('#bio');await allowed.run(plugin);
 assert.match(allowed.replies[0],/confirmó que coincide/);assert.equal(profile.reads,1);
 assert.deepEqual(profile.calls,[]);
});

test('solicitud natural de sticker muestra comandos existentes sin llamar IA ni creador',async()=>{
 let calls=0;
 const plugin=loadAssistant({isChatbotEnabled:async()=>true},{askText:async()=>{calls++;return 'IA';}});
 for(const phrase of ['quiero que crees un sticker','crea un sticker','hazme un sticker animado con sonido','¿cómo puedo hacer un sticker?']){
  const chat=ctx(phrase,'100@s.whatsapp.net',false);await chat.run(plugin);
  assert.equal(chat.replies.length,1);
  assert.match(chat.replies[0],/#s\+a/);assert.match(chat.replies[0],/#menu/);
 }
 assert.equal(calls,0);
});

test('Nexus no afirma generar imágenes ni invoca servicios para hacerlo',async()=>{
 let calls=0;
 const plugin=loadAssistant({isChatbotEnabled:async()=>true},{askText:async()=>{calls++;return 'IA';}});
 const chat=ctx('quiero que generes una imagen de un gato','100@s.whatsapp.net',false);
 await chat.run(plugin);
 assert.match(chat.replies[0],/No puedo crear ni editar imágenes/);
 assert.equal(calls,0);assert.equal(chat.socketCalls.length,0);
});

test('help y ayuda muestran utilidades de IA sin comandos de stickers y respetan la identidad del owner',async()=>{
 const plugin=loadAssistant({isChatbotEnabled:async()=>false},{askText:async()=>{throw Error('la ayuda no requiere IA');}});
 assert.ok(plugin.aliases.includes('#help'));assert.ok(plugin.aliases.includes('#ayuda'));
 assert.equal(plugin.aliases.includes('#ai'),false);
 for(const command of ['#ayuda','#help']){
  const peer=ctx(command,'100@s.whatsapp.net',false);await peer.run(plugin);
  assert.match(peer.replies[0],/@Nexus/);assert.match(peer.replies[0],/#recado/);
  assert.match(peer.replies[0],/#chat/);assert.doesNotMatch(peer.replies[0],/#ai\b/);
  assert.doesNotMatch(peer.replies[0],/#s\+a|#toimg|#mute|#off|#bio/);
  const owner=ctx(command,'100@s.whatsapp.net',true);await owner.run(plugin);
  assert.match(owner.replies[0],/#on/);assert.match(owner.replies[0],/#registro/);assert.match(owner.replies[0],/#bio/);
  assert.doesNotMatch(owner.replies[0],/#s\+a|#toimg|#paquete|#s-name/);
 }
});

test('invocación literal funciona con modo apagado y respeta las pausas del chat',async()=>{
 let protectedPause=false;let changes=0;const prompts=[];
 const plugin=loadAssistant({isChatbotEnabled:async()=>false,isChatMuted:async()=>protectedPause,isManualInvocationPaused:async()=>protectedPause,setChatbotEnabled:async()=>changes++},{askText:async(_c,_s,p)=>{prompts.push(p);return 'respuesta puntual'}});
 const dm=ctx('@nExUs, hola');await dm.run(plugin);assert.equal(dm.replies[0],'respuesta puntual');assert.deepEqual(prompts,['hola']);assert.equal(changes,0);
 const called=ctx('@Nexus');await called.run(plugin);assert.match(called.replies[0],/Aquí estoy/);
 const normal=ctx('hola');await normal.run(plugin);assert.equal(normal.replies.length,0);
 protectedPause=true;const denied=ctx('@nexus hola');await denied.run(plugin);assert.equal(denied.replies.length,0);
});

test('un interlocutor sin autoridad no cambia controles naturales ni obtiene una acción inventada por el modelo',async()=>{
 let changes=0,inferences=0;
 const state={isChatbotEnabled:async()=>true,isChatMuted:async()=>false,setChatbotEnabled:async()=>changes++,setChatMuted:async()=>changes++};
 const plugin=loadAssistant(state,{askText:async()=>{inferences++;return 'respuesta inventada'}});
 for(const text of ['@Nexus desactiva el rechazo de llamadas','@Nexus silencia los mensajes','@Nexus reactiva este chat']){
  const c=ctx(text,'100@s.whatsapp.net',false);await c.run(plugin);
  assert.match(c.replies[0],/Solo el propietario/);assert.equal(c.socketCalls.length,0);
 }
 assert.equal(changes,0);assert.equal(inferences,0);
});

test('el propietario puede silenciar y reactivar un contacto exento de rechazo de llamadas',async()=>{
 const changes=[];const plugin=loadAssistant({isChatbotEnabled:async()=>true,setChatMuted:async(jid,value)=>{changes.push([jid,value]);return true;}});
 const jid='777@lid';const mute=ctx('#mute',jid);mute.message.key.remoteJidAlt='777777777@s.whatsapp.net';await mute.run(plugin);
 assert.deepEqual(changes,[[jid,true]]);assert.deepEqual(mute.replies,[]);assert.equal(mute.socketCalls[0].content.react.text,'✅');
 const unmute=ctx('#unmute',jid);await unmute.run(plugin);assert.deepEqual(changes,[[jid,true],[jid,false]]);assert.equal(unmute.socketCalls[0].content.react.text,'✅');
 const peer=ctx('#mute',jid,false);await peer.run(plugin);assert.equal(changes.length,2);
 assert.equal(peer.socketCalls[0].content.react.text,'❌');
});
