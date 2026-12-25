'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createSpamProtection}=require('../services/spam-protection');
const good='123456789',friend='987654321';
const fixture=()=>{let now=Date.now();const guard=createSpamProtection({resolve:()=>null,now:()=>now});return {guard,get now(){return now},advance:ms=>now+=ms}};
function message(id,now,jid=good+'@s.whatsapp.net',extra={}){return {key:{id,remoteJid:jid,fromMe:false,...extra},messageTimestamp:now,message:{conversation:'test'}}}
test('15 unique incoming messages in 15 seconds cause one temporary pause; normal chatter does not',()=>{
 const f=fixture();for(let i=0;i<14;i++)assert.equal(f.guard.observe(message('m'+i,f.now),{body:'mensaje '+i}),null);
 const hit=f.guard.observe(message('m14',f.now),{body:'mensaje 14'});
 assert.equal(hit.reason,'ráfaga de mensajes');assert.equal(hit.until,f.now+600000);
 assert.equal(f.guard.observe(message('m15',f.now),{body:'otro'}),null);
 f.advance(600001);assert.equal(f.guard.observe(message('m16',f.now),{body:'hola'}),null);
});
test('detecta ocho repeticiones pero no procesa el mismo evento dos veces',()=>{
 const f=fixture();for(let i=0;i<20;i++)assert.equal(f.guard.observe(message('same',f.now),{body:'hola'}),null);
 for(let i=0;i<6;i++)assert.equal(f.guard.observe(message('m'+i,f.now),{body:'hola'}),null);
 assert.equal(f.guard.observe(message('m6',f.now),{body:'hola'}).reason,'repetición de mensajes');
});
test('excluye LID desconocido, grupos y mensajes propios',()=>{
 const f=fixture();
 for(let i=0;i<20;i++){
  assert.equal(f.guard.observe(message('unknown'+i,f.now,'144@lid'),{body:'spam'}),null);
  assert.equal(f.guard.observe(message('group'+i,f.now,'145@g.us'),{body:'spam'}),null);
  assert.equal(f.guard.observe(message('own'+i,f.now,good+'@s.whatsapp.net',{fromMe:true}),{body:'spam'}),null);
 }
});

test('la excepción de llamadas no excluye al contacto de la protección antispam',()=>{
 const f=fixture();
 for(let i=0;i<7;i++)assert.equal(f.guard.observe(message('friend'+i,f.now,'133@lid',{remoteJidAlt:friend+'@s.whatsapp.net'}),{body:'spam'}),null);
 const hit=f.guard.observe(message('friend7',f.now,friend+'@s.whatsapp.net'),{body:'spam'});
 assert.equal(hit.reason,'repetición de mensajes');
});
