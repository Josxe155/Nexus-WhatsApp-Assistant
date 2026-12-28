'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {createRequire}=require('node:module');
test('Firebase respeta mute, memoria y antispam también para una excepción de llamadas',async()=>{
 const file=path.resolve(__dirname,'../services/firebase.js'),localRequire=createRequire(file),module={exports:{}},rows=new Map();
 const rtdb={ref(key){return{get:async()=>({exists:()=>rows.has(key),val:()=>rows.get(key)??Object.fromEntries([...rows].filter(([id])=>id.startsWith(key+'/')).map(([id,value])=>[id.slice(key.length+1),value]))}),set:async(v)=>rows.set(key,v),remove:async()=>rows.delete(key),update:async entries=>{for(const [name,value] of Object.entries(entries))if(value===null)rows.delete(key+'/'+name);else rows.set(key+'/'+name,value)}}}};
 const mock={
  './firebase-clients':{createFirebaseClients:()=>({rtdb,firestore:{}})},
  '@google-cloud/firestore':{FieldValue:{}},
  '../config':{FIREBASE:{DATABASE_URL:'https://test.invalid',SERVICE_ACCOUNT:{project_id:'test',client_email:'test',private_key:'test'}}},
  './call-policy':{isExemptContact:()=>true}
 };
 vm.compileFunction(fs.readFileSync(file,'utf8'),['require','module'],{filename:file})(id=>Object.hasOwn(mock,id)?mock[id]:localRequire(id),module);
 const api=module.exports,jid='777@lid';
 await api.initializeFirebase();
 await api.setChatbotMode('text');
 assert.equal(await api.isChatMuted(jid),false);
 assert.equal(await api.setChatMuted(jid,true,{phone:'593900000001',name:'Contacto de prueba'}),true);
 assert.equal(await api.isChatMuted(jid),true);
 assert.equal(await api.isManualInvocationPaused(jid),true);
 assert.deepEqual((await api.getMutedChatEntries()).map(({jid,phone,name})=>({jid,phone,name})), [{jid,phone:'593900000001',name:'Contacto de prueba'}]);
 assert.equal(await api.memoryAllowed(jid),false);
 assert.equal(await api.setChatMuted(jid,false),true);
 assert.deepEqual(await api.getMutedChatEntries(),[]);
 assert.ok(![...rows.keys()].some(key=>key.startsWith('nexus/mutedContactDetails/')));
 assert.equal(await api.isChatMuted(jid),false);
 assert.equal(await api.pauseSpamChats([jid],Date.now()+600000),true);
 assert.equal(await api.isChatMuted(jid),true);
 assert.equal(await api.isManualInvocationPaused(jid),true);
});
