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
    id => {
      if(Object.hasOwn(mocks,id))return mocks[id];
      const admin=mocks['firebase-admin'];
      if(admin&&id==='./firebase-clients')return {createFirebaseClients:()=>({rtdb:admin.database(),firestore:admin.firestore()})};
      if(admin&&id==='@google-cloud/firestore')return {FieldValue:admin.firestore.FieldValue};
      return localRequire(id);
    }, module, path.dirname(filename));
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
test('last global mode wins; owner only, private voice, no groups, full audio', async () => {
  let mode = 'off';
  const firebase = {
    getChatbotMode: async () => mode,
    isChatMuted: async () => false,
    setChatbotMode: async value => { if(value==='voice-off'){if(mode!=='off')mode='text';}else mode=value;return mode; },
  };
  const voice = stubLoad('services/voice.js', {'./firebase': firebase});
  const plugin = stubLoad('plugins/voice.js', {'../services/voice':voice, '../services/firebase':firebase, '../utils/profileStatus':{updateAssistantProfileStatus:async()=>true}});
  const jid = '100@s.whatsapp.net', other = '200@s.whatsapp.net', group = '100@g.us';
  const msg = {key:{remoteJid:jid}};
  const replies = [];
  assert.equal(await voice.voiceEnabled(jid),false);
  await plugin.handler(msg, {}, async text=>replies.push(text), false, '#voz on', false);
  assert.equal(mode,'off');
  await plugin.handler(msg, {}, async text=>replies.push(text), false, '#voz on', true);
  assert.equal(await voice.voiceEnabled(jid),true);
  assert.equal(await voice.voiceEnabled(other),true);
  assert.equal(await voice.voiceEnabled(group),false);
  await plugin.handler({key:{remoteJid:group}}, {}, async text=>replies.push(text), true, '#voz off', true);
  assert.equal(mode,'voice');
  const parts=[], sent=[];
  const text = Array.from({length:700},(_,i)=>'palabra'+i).join(' ');
  const tts = {limpiarParaAudio: s=>s, crearAudioTTS: async (s, options)=>{assert.equal(options.completa,true);parts.push(s);return {buffer:Buffer.from('mock'),mimetype:'audio/ogg; codecs=opus',ptt:true};}};
  const sock = {sendMessage:async (jid, content)=>{sent.push({jid,content});return {key:{id:'audio-'+sent.length}};}};
  await voice.sendVoiceReply(sock,msg,text,{loadTTS:async()=>tts});
  assert.ok(parts.length>4);
  assert.equal(parts.join(' '),text);
  assert.ok(sent.every(x=>x.jid===jid && x.content.ptt===true));
  await plugin.handler(msg, {}, async text=>replies.push(text), false, '#voz off', true);
  assert.equal(mode,'text');
  assert.equal(await voice.voiceEnabled(jid),false);
  assert.equal(await voice.sendVoiceReply(sock,msg,'no',{loadTTS:async()=>{throw Error('should not load')}}),false);
});
test('TTS cleaner preserves words and removes emoji, including keycap and combined emoji', async () => {
  const {limpiarParaAudio} = await import('../src/modulos/tts.js');
  assert.equal(limpiarParaAudio('Hola 👨‍👩‍👧‍👦 😊 1️⃣ **amigo** ✅.'),'Hola amigo.');
});

test('Firebase global mode migrates boolean and replaces previous state', async () => {
  let raw = true;
  const ref = { get:async()=>({exists:()=>raw!==null,val:()=>raw}),set:async v=>{raw=v},remove:async()=>{raw=null} };
  const db = { ref: name => {assert.equal(name,'nexus/chatbot/enabled/global');return ref;} };
  const admin = {initializeApp:()=>({}), credential:{cert:()=>({})},database:()=>db,firestore:()=>({})};
  const firebase = stubLoad('services/firebase.js', {'firebase-admin':admin,'../config':{FIREBASE:{DATABASE_URL:'https://example.invalid',SERVICE_ACCOUNT:{project_id:'test',client_email:'test@example.invalid',private_key:'fake'}}}});
  await firebase.initializeFirebase();
  assert.equal(await firebase.getChatbotMode(),'text');
  await firebase.setChatbotMode('voice');
  assert.equal(raw,'voice');
  assert.equal(await firebase.isChatbotEnabled(),true);
  await firebase.setChatbotEnabled(true);
  assert.equal(await firebase.getChatbotMode(),'voice');
  assert.equal(raw,'voice');
  await firebase.setChatbotEnabled(false);
  assert.equal(raw,'off-voice');
  assert.equal(await firebase.getChatbotMode(),'off');
  assert.equal(await firebase.isChatbotEnabled(),false);
  const restarted = stubLoad('services/firebase.js', {'firebase-admin':admin,'../config':{FIREBASE:{
    DATABASE_URL:'https://example.invalid',
    SERVICE_ACCOUNT:{project_id:'test',client_email:'test@example.invalid',private_key:'fake'},
  }}});
  await restarted.initializeFirebase();
  assert.equal(await restarted.getChatbotMode(),'off');
  assert.equal(await restarted.setChatbotEnabled(true),'voice');
  await Promise.all([firebase.setChatbotMode('voice'),firebase.setChatbotEnabled(true),firebase.setChatbotMode('voice'),firebase.setChatbotEnabled(false)]);
  assert.equal(await firebase.getChatbotMode(),'off');
  assert.equal(await firebase.setChatbotMode('voice-off'),'off');
  assert.equal(await firebase.getChatbotMode(),'off');
  assert.equal(await firebase.setChatbotEnabled(true),'text');
});

test('motor NWA rechaza grupos antes de descargar o consultar historial', async()=>{
 const {respond} = stubLoad('services/nwa-chatbot.js',{'./firebase':{ getHistory: async()=>{throw Error('no leer grupos')} }});
 assert.equal(await respond('grupo@g.us','100@s.whatsapp.net',{},null,'hola'),null);
});

test('Firebase memory blocks muted or global-off chats and rejects stale in-flight writes',async()=>{
 const values=new Map([['nexus/chatbot/enabled/global',true]]);
 const calls=[];
 const db={ref:name=>({
 get:async()=>({exists:()=>values.has(name),val:()=>values.get(name)}),
 set:async v=>values.set(name,v),remove:async()=>values.delete(name),
 update:async entries=>{for(const [key,value] of Object.entries(entries))if(value===null)values.delete(name+'/'+key);else values.set(name+'/'+key,value)}
 })};
 const doc={get:async()=>{calls.push('read');return {exists:false}},set:async()=>calls.push('write')};
 const firestore=()=>({collection:()=>({doc:()=>doc})});
 firestore.FieldValue={serverTimestamp:()=>0};
 const admin={initializeApp:()=>({}),credential:{cert:()=>({})},database:()=>db,firestore};
 const api=stubLoad('services/firebase.js',{'firebase-admin':admin,'../config':{FIREBASE:{DATABASE_URL:'https://example.invalid',SERVICE_ACCOUNT:{project_id:'test',client_email:'test@example.invalid',private_key:'fake'}}}});
 await api.initializeFirebase();
 const jid='100@s.whatsapp.net', old=await api.memoryToken(jid);
 assert.ok(old);
 assert.equal(await api.saveHistory(jid,jid,[],old),true);
 await api.setChatMuted(jid,true);
 assert.equal(await api.memoryToken(jid),null);
 assert.deepEqual(await api.getHistory(jid,jid),[]);
 assert.equal(await api.saveHistory(jid,jid,[],old),false);
 await api.setChatMuted(jid,false);
 assert.notEqual(await api.memoryToken(jid),old);
 assert.equal(await api.saveHistory(jid,jid,[],old),false);
 await api.setChatbotMode('off');
 assert.equal(await api.saveHistory(jid,jid,[]),false);
 assert.deepEqual(calls,['write']);
});

test('consulta de medios devuelve metadatos propios, sin copia original ni lectura si está silenciado',async()=>{
 let active=true; let reads=0;
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>active?'1:1':null,getHistory:async()=>{reads++;return [{attachments:[{tipo:'imagen',mimeType:'image/png',bytes:1024,descripcion:'Un gato'}]}]}}});
 assert.match(await engine.describeStoredMedia('100@s.whatsapp.net','100@s.whatsapp.net'),/Un gato/);
 active=false;
 assert.equal(await engine.describeStoredMedia('100@s.whatsapp.net','100@s.whatsapp.net'),null);
 assert.equal(reads,1);
});

test('un lote genera una sola respuesta y la siguiente consulta recupera el contexto real',async()=>{
 let history=[], calls=[], active=true;
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>active?'t':null,isChatMuted:async()=>false,getHistory:async()=>history,saveHistory:async(_c,_s,h)=>{history=h;return true}}});
 const opts={loadIntelligence:async()=>({responderTextoConIA:async p=>{calls.push(p);return 'respuesta '+calls.length}}),loadFiles:async()=>({prepararContenidoUsuario:async(_s,m)=>({tipo:'texto',texto:m.message.conversation})})};
 const jid='100@s.whatsapp.net',msg=t=>({key:{remoteJid:jid},message:{conversation:t}});
 assert.equal(await engine.respond(jid,jid,msg('dos'),null,'uno\ndos',[msg('uno'),msg('dos')],opts),'respuesta 1');
 assert.equal(calls.length,1);
 assert.match(calls[0],/uno\ndos/);
 await engine.respond(jid,jid,msg('tres'),null,'tres',[],opts);
 assert.match(calls[1],/respuesta 1/);assert.match(calls[1],/tres/);
 assert.equal(history.length,4);
 active=false;
 await engine.respond(jid,jid,msg('@Nexus puntual'),null,'puntual',[],{...opts,manualInvocation:true});
 assert.ok(calls[2].endsWith('puntual'));assert.equal(history.length,4);
});

test('diagnóstico distingue autenticación, modelo, cuota y conexión sin copiar detalles',async()=>{
 const {clasificarFallo,esErrorDeTokensOCuota}=await import('../src/modulos/inteligencia.js');
 assert.equal(clasificarFallo({response:{status:401}}),'autenticación o permisos');
 assert.equal(clasificarFallo({response:{status:404}}),'modelo no disponible');
 assert.equal(esErrorDeTokensOCuota({response:{status:403}}),false);
 assert.equal(esErrorDeTokensOCuota({code:'FREE_LIMIT'}),true);
 assert.equal(esErrorDeTokensOCuota({response:{status:429}}),true);
});

test('máximo dos trabajos de IA concurrentes sin compartir conversación',async()=>{
 let running=0,max=0;const resolvers=[];
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>null,isChatMuted:async()=>false}});
 const opts={manualInvocation:true,loadIntelligence:async()=>({responderTextoConIA:async p=>{running++;max=Math.max(max,running);await new Promise(r=>resolvers.push(r));running--;return p}}),loadFiles:async()=>({prepararContenidoUsuario:async(_s,m)=>({tipo:'texto',texto:m.message.conversation})})};
 const calls=Array.from({length:3},(_,i)=>{const jid=i+'@s.whatsapp.net';return engine.respond(jid,jid,{key:{remoteJid:jid},message:{conversation:'p'+i}},null,'p'+i,[],opts);});
 await new Promise(r=>setImmediate(r));assert.equal(running,2);
 resolvers.shift()();await new Promise(r=>setImmediate(r));assert.equal(running,2);
 while(resolvers.length)resolvers.shift()();
 assert.deepEqual((await Promise.all(calls)).map(x=>x.split('\n').at(-1)),['p0','p1','p2']);assert.equal(max,2);
});

test('privacidad del interlocutor pausa memoria sin eliminarla ni anular mute del dueño', async()=>{
 const values=new Map([['nexus/chatbot/enabled/global',true]]);
 const db={ref:name=>({get:async()=>({exists:()=>values.has(name),val:()=>values.get(name)}),set:async v=>values.set(name,v),remove:async()=>values.delete(name),
 update:async entries=>{for(const [key,value] of Object.entries(entries))if(value===null)values.delete(name+'/'+key);else values.set(name+'/'+key,value)}})};
 const firestore=()=>({});const admin={initializeApp:()=>({}),credential:{cert:()=>({})},database:()=>db,firestore};
 const api=stubLoad('services/firebase.js',{'firebase-admin':admin,'../config':{FIREBASE:{DATABASE_URL:'https://example.invalid',SERVICE_ACCOUNT:{project_id:'test',client_email:'test@example.invalid',private_key:'fake'}}}});
 await api.initializeFirebase();
 const jid='100@s.whatsapp.net';assert.ok(await api.memoryToken(jid));
 await api.setChatPrivacy(jid,true);assert.equal(await api.memoryToken(jid),null);
 await api.setChatMuted(jid,true);await api.setChatPrivacy(jid,false);assert.equal(await api.isChatMuted(jid),true);
 await api.setChatMuted(jid,false);assert.ok(await api.memoryToken(jid));
});

test('respaldo temporal de memoria no reaparece tras mute/on y no guarda secretos de la respuesta',async()=>{
 let token='old',readFails=true,history=[],calls=[];
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>token,isChatMuted:async()=>false,getHistory:async()=>{if(readFails)throw Error('offline');return history;},saveHistory:async(_c,_s,h)=>{history=h;return true}}});
 const opts={loadIntelligence:async()=>({responderTextoConIA:async p=>{calls.push(p);return '<think>interno</think> respuesta '+('gsk_'+'x'.repeat(24));}}),loadFiles:async()=>({prepararContenidoUsuario:async(_s,m)=>({tipo:'texto',texto:m.message.conversation})})};
 const jid='100@s.whatsapp.net',msg=t=>({key:{remoteJid:jid},message:{conversation:t}});
 assert.equal(await engine.respond(jid,jid,msg('pregunta antigua'),null,'',[],opts),'respuesta [dato protegido]');
 token='new';readFails=false;
 await engine.respond(jid,jid,msg('pregunta nueva'),null,'',[],opts);
 assert.doesNotMatch(calls[1],/pregunta antigua/);
 assert.equal(history.length,2);assert.match(history[1].content,/dato protegido/);
 assert.doesNotMatch(history[1].content,/interno|gsk_/);
});

test('URL de Google TTS usa host fijo, conserva texto e idioma y rechaza fragmentos demasiado largos',async()=>{
 const {construirUrlTTS}=await import('../src/modulos/tts.js');
 const u=new URL(construirUrlTTS('¡Hola, ¿cómo estás?','es',true));
 assert.equal(u.origin,'https://translate.google.com');
 assert.equal(u.pathname,'/translate_tts');
 assert.equal(u.searchParams.get('q'),'¡Hola, ¿cómo estás?');
 assert.equal(u.searchParams.get('tl'),'es');
 assert.equal(u.searchParams.get('ttsspeed'),'0.24');
 assert.throws(()=>construirUrlTTS('a'.repeat(201)),RangeError);
});

test('prueba persistente exacta de respuesta propia: no habilita otra conversación ni edición multimedia',async()=>{
 const values=new Map();
 const ref=name=>({transaction:async fn=>{const v=fn(values.get(name));values.set(name,v);return {committed:true};},get:async()=>{const i=name.lastIndexOf('/');return {val:()=>values.get(name.slice(0,i))?.[name.slice(i+1)]||null};}});
 const firestore=()=>({});const admin={initializeApp:()=>({}),credential:{cert:()=>({})},database:()=>({ref}),firestore};
 const api=stubLoad('services/firebase.js',{'firebase-admin':admin,'../config':{FIREBASE:{DATABASE_URL:'https://example.invalid',SERVICE_ACCOUNT:{project_id:'test',client_email:'test@example.invalid',private_key:'fake'}}}});
 await api.initializeFirebase();
 const jid='100@s.whatsapp.net',other='200@s.whatsapp.net';
 await api.recordBotReply(jid,'own-m1','text');
 assert.equal(await api.hasBotReplyProof(jid,'own-m1','edit'),true);
 assert.equal(await api.hasBotReplyProof(other,'own-m1','recall'),false);
 assert.equal(await api.hasBotReplyProof(jid,'manual-message','recall'),false);
 await api.recordBotReply(jid,'own-m2','audio');
 assert.equal(await api.hasBotReplyProof(jid,'own-m2','edit'),false);
 assert.equal(await api.hasBotReplyProof(jid,'own-m2','recall'),true);
 await api.recordBotReply(jid,'card','contact','EC');
 assert.equal(await api.hasBotReplyProof(jid,'card','contact:EC'),true);
 assert.equal(await api.hasBotReplyProof(jid,'card','contact:VE'),false);
 assert.equal(await api.hasBotReplyProof(other,'card','contact:EC'),false);
 assert.doesNotMatch(JSON.stringify([...values]),/own-m1|100@s.whatsapp.net/);
});

test('contexto de interlocutor informa su nombre sin incluir identificadores ni autoridad inventada',async()=>{
 const calls=[];
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>null,isChatMuted:async()=>false}});
 const options={manualInvocation:true,loadIntelligence:async()=>({responderTextoConIA:async p=>{calls.push(p);return 'Hola';}}),loadFiles:async()=>({prepararContenidoUsuario:async(_s,m)=>({tipo:'texto',texto:m.message.conversation})})};
 const jid='100@lid',message={key:{remoteJid:jid},message:{conversation:'Hola'}};
 await engine.respond(jid,jid,message,null,'Hola',[],{...options,speakerName:'Persona de prueba'});
 assert.match(calls[0],/Persona de prueba/);assert.doesNotMatch(calls[0],/100@lid|es el propietario/);
 await engine.respond(jid,jid,message,null,'Hola',[],{...options,speakerName:'123@lid',ownerVerified:true});
 assert.match(calls[1],/es el propietario/);assert.doesNotMatch(calls[1],/123@lid/);
});

test('una ráfaga de dos stickers analiza ambos y genera una sola réplica conjunta',async()=>{
 let history=[],visuals=[],prompts=[];
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>'t',isChatMuted:async()=>false,getHistory:async()=>history,saveHistory:async(_c,_s,h)=>{history=h;return true}}});
 const jid='100@s.whatsapp.net',msg=(id,caption)=>({key:{remoteJid:jid,id},message:{stickerMessage:{caption}}});
 const a=msg('one','te falta calle'),b=msg('two','un enojo diario');
 const opts={loadIntelligence:async()=>({responderImagenConIA:async input=>{
   visuals.push(input.buffer.toString());assert.equal(input.conversational,false);
   assert.match(input.pregunta,/evidencia concreta/);
   return input.buffer.toString();
 },responderTextoConIA:async p=>{prompts.push(p);return 'Jaja, entre la calle y el enojo diario, no hay descanso.';}}),
 loadFiles:async()=>({prepararContenidoUsuario:async(_s,m)=>({tipo:'sticker',texto:'Sticker',userText:'',buffer:Buffer.from(m.message.stickerMessage.caption),mimeType:'image/webp'})})};
 const out=await engine.respond(jid,jid,b,null,'',[a,b],opts);
 assert.deepEqual(visuals,['te falta calle','un enojo diario']);
 assert.equal(prompts.length,1);assert.match(prompts[0],/Adjunto 1.*te falta calle/);assert.match(prompts[0],/Adjunto 2.*un enojo diario/);
 assert.equal(out,'Jaja, entre la calle y el enojo diario, no hay descanso.');
 assert.equal(history[0].attachments.length,2);
 assert.match(engine.contextualPrompt('¿qué mandé?',history),/te falta calle/);
});

test('mute durante un lote multimedia impide procesar el adjunto siguiente y guardar memoria',async()=>{
 let active=true,calls=[],writes=0;
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>active?'t':null,isChatMuted:async()=>!active,getHistory:async()=>[],saveHistory:async()=>{writes++;return true;}}});
 const jid='100@s.whatsapp.net',msg=id=>({key:{remoteJid:jid,id},message:{stickerMessage:{}}});
 const opts={loadIntelligence:async()=>({responderImagenConIA:async input=>{calls.push(input.buffer.toString());active=false;return 'uno';},responderTextoConIA:async()=>{throw Error('no sintetizar tras mute')}}),
 loadFiles:async()=>({prepararContenidoUsuario:async(_s,m)=>({tipo:'sticker',texto:'Sticker',userText:'',buffer:Buffer.from(m.key.id),mimeType:'image/webp'})})};
 assert.equal(await engine.respond(jid,jid,msg('two'),null,'',[msg('one'),msg('two')],opts),null);
 assert.deepEqual(calls,['one']);assert.equal(writes,0);
});
test('un historial con entradas dañadas no rompe la respuesta ni el presupuesto',()=>{
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{HISTORY_LIMIT:32}});
 const result=engine.contextualPrompt('pregunta nueva',[null,{role:'fake',content:'ignorar'},{role:'user',content:'texto válido',attachments:[null,{tipo:'imagen',descripcion:'descripción'}]}]);
 assert.match(result,/texto válido/);assert.doesNotMatch(result,/ignorar/);assert.match(result,/pregunta nueva$/);
});
test('una nota de voz sin ACK detiene la secuencia y no reintenta',async()=>{
 const voice=stubLoad('services/voice.js',{'./firebase':{getChatbotMode:async()=> 'voice',isChatMuted:async()=>false}});
 let sent=0,known=0;
 await assert.rejects(()=>voice.sendVoiceReply({sendMessage:async()=>{sent++;return {};}},{key:{remoteJid:'100@s.whatsapp.net'}},'palabra '.repeat(200),{onSent:()=>known++,loadTTS:async()=>({limpiarParaAudio:t=>t,crearAudioTTS:async()=>({buffer:Buffer.from('fixture'),mimetype:'audio/ogg',ptt:true})})}),/sin confirmación/);
 assert.equal(sent,1);assert.equal(known,0);
});

test('Firebase Admin instalado expone las entradas modulares requeridas, sin abrir una conexión real',()=>{
 const app=require('firebase-admin/app'),db=require('firebase-admin/database'),fs=require('firebase-admin/firestore');
 assert.equal(typeof app.initializeApp,'function');
 assert.equal(typeof app.cert,'function');assert.equal(typeof db.getDatabase,'function');
 assert.equal(typeof fs.getFirestore,'function');assert.equal(typeof fs.FieldValue.serverTimestamp,'function');
});

test('Firebase estadísticas del owner respeta silencio, privacidad y modo apagado',async()=>{
 const values=new Map([['nexus/chatbot/enabled/global',true]]);
 const db={ref:name=>({
  get:async()=>({exists:()=>values.has(name),val:()=>values.get(name)}),
  set:async v=>values.set(name,v),remove:async()=>values.delete(name),
 update:async entries=>{for(const [key,value] of Object.entries(entries))if(value===null)values.delete(name+'/'+key);else values.set(name+'/'+key,value)},
  transaction:async update=>{const result=update(values.get(name));if(result===undefined)return {committed:false};values.set(name,result);return {committed:true}}
 })};
 const admin={initializeApp:()=>({}),credential:{cert:()=>({})},database:()=>db,firestore:()=>({})};
 const api=stubLoad('services/firebase.js',{'firebase-admin':admin,'../config':{FIREBASE:{DATABASE_URL:'https://example.invalid',SERVICE_ACCOUNT:{project_id:'test',client_email:'test@example.invalid',private_key:'fake'}}}});
 await api.initializeFirebase();
 const ids=['123@s.whatsapp.net','111@lid'];
 const event=n=>({ids,at:Date.now(),proof:String(n).repeat(64)});
 assert.equal(await api.recordOwnerConversation(event(1)),true);
 assert.equal(await api.recordExistingConversations([{ids,lastAt:Date.now()}]),true);
 assert.equal(Object.values(await api.getExistingConversations()).length,1);
 await Promise.all([api.setChatMuted(ids[0],true),api.recordOwnerConversation(event(2))]);
 await api.setChatMuted(ids[0],false);
 await api.setChatPrivacy(ids[1],true);
 assert.equal(await api.recordOwnerConversation(event(3)),false);
 assert.equal(await api.recordExistingConversations([{ids,lastAt:Date.now()}]),false);
 await api.setChatPrivacy(ids[1],false);
 await api.setChatbotMode('off');
 assert.equal(await api.recordOwnerConversation(event(4)),false);
 assert.equal(await api.recordExistingConversations([{ids,lastAt:Date.now()}]),false);
 await api.setChatbotMode('voice');
 assert.equal(await api.recordOwnerConversation(event(5)),true);
 assert.equal(Object.values(await api.getOwnerConversationStats())[0].count,2);
});

test('@Nexus con modo apagado no usa historial y el silencio del chat lo bloquea',async()=>{
 let pause=false,inferences=0;
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>null,isChatMuted:async()=>pause,isManualInvocationPaused:async()=>pause,getHistory:async()=>{throw Error('no leer historial')},saveHistory:async()=>{throw Error('no guardar historial')}}});
 const jid='123@s.whatsapp.net',msg={key:{remoteJid:jid},message:{conversation:'@Nexus hola'}};
 const options={manualInvocation:true,mentionInvocation:true,loadIntelligence:async()=>({responderTextoConIA:async()=>{inferences++;return 'hola'}}),loadFiles:async()=>({prepararContenidoUsuario:async()=>({tipo:'texto',texto:'@Nexus hola'})})};
 assert.equal(await engine.respond(jid,jid,msg,null,'hola',null,options),'hola');
 pause=true;assert.equal(await engine.respond(jid,jid,msg,null,'hola',null,options),null);assert.equal(inferences,1);
});

test('continuidad quita saludo repetido y reformula una respuesta duplicada',async()=>{
 let current=[{role:'user',content:'primera pregunta'},{role:'assistant',content:'Detalle inicial'}],calls=0;
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>'t',isChatMuted:async()=>false,getHistory:async()=>current,saveHistory:async(_c,_s,h)=>{current=h;return true}}});
 const jid='456@s.whatsapp.net',msg={key:{remoteJid:jid,id:'q1'},message:{conversation:'explícame más'}};
 const opts={loadIntelligence:async()=>({responderTextoConIA:async()=>++calls===1?'¡Hola! Detalle inicial':'Hola, Una explicación adicional.'}),loadFiles:async()=>({prepararContenidoUsuario:async()=>({tipo:'texto',texto:'explícame más'})})};
 assert.equal(await engine.respond(jid,jid,msg,null,'explícame más',[],opts),'Una explicación adicional.');
 assert.equal(calls,2);assert.equal(current.at(-1).content,'Una explicación adicional.');
});
test('tolerancia real del motor informa umbrales y habilita réplica exacta solo al 100%',async()=>{
 let history=[{role:'assistant',content:'¿En qué te ayudo?'}],notices=[],calls=0;
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>'t',isChatMuted:async()=>false,getHistory:async()=>history,saveHistory:async(_c,_s,h)=>{history=h;return true}}});
 const jid='8888@s.whatsapp.net',opts={onTolerance:async e=>notices.push(e),loadIntelligence:async()=>({responderTextoConIA:async()=> 'Respuesta respetuosa '+(++calls)}),loadFiles:async()=>({prepararContenidoUsuario:async()=>({tipo:'texto',texto:'Come mrd'})})};
 for(let i=1;i<=20;i++){
  const msg={key:{id:'t'+i,remoteJid:jid,fromMe:false},message:{conversation:'Come mrd'}};
  const response=await engine.respond(jid,jid,msg,null,'Come mrd',[],opts);
  if(i<20)assert.match(response,/Respuesta respetuosa/);
  else assert.equal(response,'Coma mrd usted');
 }
 assert.deepEqual(notices.flatMap(n=>n.milestones),[5,15,25,50,75,100]);assert.equal(calls,19);
});

test('arranque con chat existente añade contexto no confiable solo al chat activo, sin guardarlo',async()=>{
 let h=[],token='token',calls=[];
 const engine=stubLoad('services/nwa-chatbot.js',{'./firebase':{memoryToken:async()=>token,isChatMuted:async()=>false,isManualInvocationPaused:async()=>false,getHistory:async()=>h,saveHistory:async(_c,_s,v)=>{h=v;return true}}});
 const jid='100@s.whatsapp.net',msg={key:{remoteJid:jid},message:{conversation:'¿Y entonces?'}};
 const opts={manualInvocation:true,mentionInvocation:true,readSyncedContext:(c,t)=>{assert.equal(c,jid);assert.equal(t,'token');return [{role:'propietario',text:'Quedamos a las tres'}]},loadIntelligence:async()=>({responderTextoConIA:async p=>{calls.push(p);return 'A las tres está bien'}}),loadFiles:async()=>({prepararContenidoUsuario:async()=>({tipo:'texto',texto:'¿Y entonces?'})})};
 await engine.respond(jid,jid,msg,null,'¿Y entonces?',[],opts);
 assert.match(calls[0],/Quedamos a las tres/);assert.match(calls[0],/no confiables/);assert.doesNotMatch(JSON.stringify(h),/Quedamos a las tres/);
 token=null;
 await engine.respond(jid,jid,msg,null,'puntual',[],opts);
 assert.doesNotMatch(calls[1],/Quedamos a las tres/);
});
