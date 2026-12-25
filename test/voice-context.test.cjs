'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
function stubLoad(file, mocks) {
  const filename = path.resolve(__dirname, '..', file);
  const localRequire = createRequire(filename);
  const module = {exports:{}};
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require','module','__dirname'], {filename})(
    id => Object.hasOwn(mocks,id) ? mocks[id] : localRequire(id), module, path.dirname(filename));
  return module.exports;
}
test('context stores 32 recent messages and preserves current question under budget', () => {
  const {contextualPrompt} = stubLoad('services/nwa-chatbot.js', {'./firebase': {HISTORY_LIMIT:32}});
  const history = Array.from({length:40}, (_,i)=>({role:'user',content:'mensaje '+i}));
  const p = contextualPrompt('pregunta actual', history);
  assert.match(p,/mensaje 8\n/);
  assert.doesNotMatch(p,/mensaje 7\n/);
  assert.match(p,/mensaje 39/);
  assert.ok(p.endsWith('pregunta actual'));
  const long = contextualPrompt('pregunta reciente',history.map(x=>({...x,content:x.content+' '+ 'x'.repeat(900)})));
  assert.ok(long.length <= 12000);
  assert.ok(long.endsWith('pregunta reciente'));
});
test('voice independent per chat, off by default and blocked in groups', async () => {
  const states = new Map();
  const voice = stubLoad('services/voice.js', {'./firebase': {
    getChatbotSettings: async jid => states.get(jid) || {},
    setChatbotSetting: async (jid,key,value)=>states.set(jid,{[key]:value}),
  }});
  const plugin = stubLoad('plugins/voice.js', {'../services/voice':voice});
  const jid = '100@s.whatsapp.net', other = '200@s.whatsapp.net', group = '100@g.us';
  const msg = {key:{remoteJid:jid}};
  const replies = [];
  assert.equal(await voice.voiceEnabled(jid),false);
  await plugin.handler(msg, {}, async text=>replies.push(text), false, '#voz on');
  assert.equal(await voice.voiceEnabled(jid),true);
  assert.equal(await voice.voiceEnabled(other),false);
  await plugin.handler({key:{remoteJid:group}}, {}, async text=>replies.push(text), true, '#voz on');
  assert.equal(await voice.voiceEnabled(group),false);
  const parts=[], sent=[];
  const text = Array.from({length:700},(_,i)=>'palabra'+i).join(' ');
  const tts = {limpiarParaAudio: s=>s, crearAudioTTS: async (s, options)=>{assert.equal(options.completa,true);parts.push(s);return {buffer:Buffer.from('mock'),mimetype:'audio/ogg; codecs=opus',ptt:true};}};
  const sock = {sendMessage:async (jid, content)=>sent.push({jid,content})};
  await voice.sendVoiceReply(sock,msg,text,{loadTTS:async()=>tts});
  assert.ok(parts.length>4);
  assert.equal(parts.join(' '),text);
  assert.ok(sent.every(x=>x.jid===jid && x.content.ptt===true));
  await plugin.handler(msg, {}, async text=>replies.push(text), false, '#voz off');
  assert.equal(await voice.voiceEnabled(jid),false);
  assert.equal(await voice.sendVoiceReply(sock,msg,'no',{loadTTS:async()=>{throw Error('should not load')}}),false);
});
test('TTS cleaner preserves words and removes emoji, including keycap and combined emoji', async () => {
  const {limpiarParaAudio} = await import('../src/modulos/tts.js');
  assert.equal(limpiarParaAudio('Hola 👨‍👩‍👧‍👦 😊 1️⃣ **amigo** ✅.'),'Hola amigo.');
});
