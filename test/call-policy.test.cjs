'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {classifyCallPolicy,createCallPolicy,isExemptContact}=require('../services/call-policy');
const good='123456789',friend='987654321',now=Date.now();
const calls=[];
const fixture=()=>{
 let mode=false;const rejected=[];
 const policy=createCallPolicy({getMode:async()=>mode,setMode:async v=>mode=v,load:()=>new Set([friend]),now:()=>now,logger:{info(){},warn(){}}});
 const sock={rejectCall:async(id,jid)=>{rejected.push({id,jid});},signalRepository:{lidMapping:{getPNForLID:async id=>id==='111@lid'?friend+'@s.whatsapp.net':null}}};
 return {policy,sock,rejected,get mode(){return mode}};
};
function offer(id,from=good+'@s.whatsapp.net',extra={}){return {id,from,chatId:from,status:'offer',offline:false,date:new Date(now),...extra}}
test('entiende activación y desactivación explícitas en español',()=>{
 assert.equal(classifyCallPolicy('@nexus voy a jugar, quiero que rechaces cualquier llamada'),'reject');
 assert.equal(classifyCallPolicy('@Nexus, ya terminé de jugar'),'allow');
 assert.equal(classifyCallPolicy('#llamadas'),'status');
 assert.equal(classifyCallPolicy('@nexus quiero que todas las llamadas sean rechazadas'),'reject');
 assert.equal(classifyCallPolicy('me gusta jugar'),null);
});
test('modo juego rechaza solo llamadas privadas identificadas, una vez y mientras está activo',async()=>{
 const f=fixture();const call=offer('call1');
 await f.policy.onCalls(f.sock,[call]);assert.equal(f.rejected.length,0);
 assert.match(await f.policy.command('reject'),/activado/);
 await f.policy.onCalls(f.sock,[call,call,offer('offline',undefined,{offline:true}),offer('group',undefined,{isGroup:true}),offer('stale',undefined,{date:new Date(now-100000)})]);
 assert.deepEqual(f.rejected,[{id:'call1',jid:good+'@s.whatsapp.net'}]);
 await f.policy.command('allow');await f.policy.onCalls(f.sock,[offer('call2')]);assert.equal(f.rejected.length,1);
});
test('excepción de número y LID, desconocidos y discrepancias nunca se rechazan',async()=>{
 const f=fixture();await f.policy.command('reject');
 await f.policy.onCalls(f.sock,[offer('friend',friend+'@s.whatsapp.net'),offer('friend-alt','222@lid',{callerPn:friend+'@s.whatsapp.net'}),offer('mapped','111@lid'),offer('unknown','333@lid'),offer('conflict','111@lid',{callerPn:good+'@s.whatsapp.net'}),offer('safe')]);
 assert.deepEqual(f.rejected,[{id:'safe',jid:good+'@s.whatsapp.net'}]);
 assert.equal(isExemptContact(friend+'@s.whatsapp.net',{exceptions:new Set([friend])}),true);
 assert.equal(isExemptContact('111@lid',{exceptions:new Set([friend]),resolve:()=>friend}),true);
 assert.equal(isExemptContact(good+'@s.whatsapp.net',{exceptions:new Set([friend])}),false);
});
test('si no hay configuración privada válida no se activa ni se rechaza',async()=>{
 let set=0;const p=createCallPolicy({getMode:async()=>true,setMode:async()=>set++,load:()=>null,logger:{}});
 assert.match(await p.command('reject'),/No activé/);assert.equal(set,0);
 let reject=0;await p.onCalls({rejectCall:async()=>reject++},[offer('safe')]);assert.equal(reject,0);
});

test('variantes naturales de silenciar llamadas se interceptan y no confunden chats ni preguntas',()=>{
 for(const text of ['@nexus silenciar llamadas','@nexus quiero que silencies las llamadas que entren','@Nexus, quiero silenciar todas las llamadas','@NEXUS quiero que rechaces cualquier llamada','＠Nexus silenciar llamadas','#llamadas silenciar'])assert.equal(classifyCallPolicy(text),'reject',text);
 for(const text of ['@nexus quiero que permitas las llamadas que entren','@nexus deja de silenciar las llamadas','#llamadas desilenciar'])assert.equal(classifyCallPolicy(text),'allow',text);
 for(const text of ['@nexus no silencies las llamadas','@nexus ¿cómo puedo silenciar llamadas?','@nexus silencia el chat','@nexus silencia llamadas de María','cita: silenciar llamadas'])assert.equal(classifyCallPolicy(text),null,text);
});
