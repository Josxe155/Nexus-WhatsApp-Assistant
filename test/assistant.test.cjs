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
    if (id === '../services/firebase') return state;
    if (id === '../services/voice') return { sendVoiceReply: async () => false };
    if (id === '../services/nwa-chatbot') return { respond: async (chat, sender, _message, _sock, prompt) => ai.askText ? ai.askText(chat, sender, prompt) : 'respuesta IA' };
    if (id === '../utils/profileStatus') return { updateAssistantProfileStatus: async (_sock, enabled) => { profile.calls?.push(enabled); return true; } };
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
    async setChatbotEnabled(value) { enabled = value; changes.push(value); },
    async isChatMuted() { return false; },
    async setChatMuted() {},
    async clearHistory() {},
  }, {}, profile);
  const on = ctx('#on');
  await on.run(plugin);
  assert.equal(enabled, true);
  assert.match(on.replies[0], /Chatbot global.*activado/i);
  const off = ctx('#off');
  await off.run(plugin);
  assert.equal(enabled, false);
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
