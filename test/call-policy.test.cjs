'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {classifyCallPolicy,classifyMessagePolicy,createCallPolicy,isExemptContact,callRejectionNotice,RING_MS}=require('../services/call-policy');
const good='123456789',friend='987654321',now=Date.now();
const calls=[];
const fixture=({wait=async()=>{},clock=()=>now}={})=>{
 let mode=false;const rejected=[];
 const policy=createCallPolicy({getMode:async()=>mode,setMode:async v=>mode=v,load:()=>new Set([friend]),now:clock,wait,logger:{info(){},warn(){}}});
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
 const f=fixture();const call=offer('call1'),before=offer('mode-off');
 await f.policy.onCalls(f.sock,[before]);assert.equal(f.rejected.length,0);
 assert.match(await f.policy.command('reject'),/activado/);
 await f.policy.onCalls(f.sock,[before,call,call,offer('offline',undefined,{offline:true}),offer('group',undefined,{isGroup:true}),offer('stale',undefined,{date:new Date(now-100000)})]);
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
 let set=0;const p=createCallPolicy({getMode:async()=>true,setMode:async()=>set++,load:()=>null,wait:async()=>{},logger:{}});
 assert.match(await p.command('reject'),/No activé/);assert.equal(set,0);
 let reject=0;await p.onCalls({rejectCall:async()=>reject++},[offer('safe')]);assert.equal(reject,0);
});

test('variantes naturales de silenciar llamadas se interceptan y no confunden chats ni preguntas',()=>{
 for(const text of ['@nexus silenciar llamadas','@nexus quiero que silencies las llamadas que entren','@Nexus, quiero silenciar todas las llamadas','@NEXUS quiero que rechaces cualquier llamada','＠Nexus silenciar llamadas','#llamadas silenciar'])assert.equal(classifyCallPolicy(text),'reject',text);
 for(const text of ['@nexus quiero que permitas las llamadas que entren','@nexus deja de silenciar las llamadas','#llamadas desilenciar'])assert.equal(classifyCallPolicy(text),'allow',text);
 for(const text of ['@nexus ¿cómo puedo silenciar llamadas?','@nexus silencia el chat','@nexus silencia llamadas de María','cita: silenciar llamadas'])assert.equal(classifyCallPolicy(text),null,text);
});

test('espera dos segundos, avisa solo tras rechazo confirmado, sin duplicar',async()=>{
 let t=now,release,entered;const waiting=new Promise(r=>entered=r),notices=[];
 const f=fixture({clock:()=>t,wait:ms=>{assert.equal(ms,RING_MS);entered();return new Promise(r=>release=()=>{t+=ms;r()})}});
 await f.policy.command('reject');const call=offer('wait');
 const job=f.policy.onCalls(f.sock,[call],{onRejected:async event=>notices.push(event)});
 await waiting;assert.equal(f.rejected.length,0);assert.equal(notices.length,0);
 await f.policy.onCalls(f.sock,[call],{onRejected:async event=>notices.push(event)});
 release();await job;assert.equal(f.rejected.length,1);assert.equal(notices.length,1);
 assert.equal(notices[0].calledAt,now);assert.equal(notices[0].rejectedAt,now+2000);
 const text=callRejectionNotice({...notices[0],name:'Persona de prueba'});
 assert.match(text,/LLAMADA RECHAZADA/);assert.match(text,/Persona de prueba/);assert.match(text,/Hora de llamada/);assert.match(text,/Hora de rechazo/);assert.match(text,/Ecuador/);
});
test('cancela espera por terminar, aceptar, desactivar o superar ventana máxima',async()=>{
 for(const why of ['terminate','accept','allow','late']){
  let t=now,release,entered;const waiting=new Promise(r=>entered=r);
  const f=fixture({clock:()=>t,wait:ms=>{entered();return new Promise(r=>release=()=>{t+=why==='late'?4000:ms;r()})}});
  await f.policy.command('reject');const call=offer('cancel-'+why);let notices=0;
  const job=f.policy.onCalls(f.sock,[call],{onRejected:async()=>notices++});
  await waiting;
  if(why==='allow')await f.policy.command('allow');else if(why!=='late')await f.policy.onCalls(f.sock,[{...call,status:why}]);
  release();await job;assert.equal(f.rejected.length,0,why);assert.equal(notices,0);
 }
});
test('rechazo no confirmado no genera aviso ni reintento',async()=>{
 const f=fixture();await f.policy.command('reject');let attempts=0,notices=0;
 f.sock.rejectCall=async()=>{attempts++;throw Error('no confirmado')};
 const call=offer('failure'),opts={onRejected:async()=>notices++};
 await f.policy.onCalls(f.sock,[call],opts);await f.policy.onCalls(f.sock,[call],opts);
 assert.equal(attempts,1);assert.equal(notices,0);
});

test('control de rechazo reconoce desactivar/activar el rechazo, conjugaciones y estado',()=>{
 for(const x of ['@nexus desactiva el rechazo de llamadas','@nexus quiero que desactives el rechazo automático de las llamadas','@Nexus quita el bloqueo de llamadas','@nexus no rechaces las llamadas','@nexus quiero que no silencies las llamadas','@nexus vuelve a permitir las llamadas'])assert.equal(classifyCallPolicy(x),'allow',x);
 for(const x of ['@nexus activa el rechazo de llamadas','@Nexus, por favor, habilita el rechazo automático de las llamadas','@nexus quiero que actives el rechazo de llamadas'])assert.equal(classifyCallPolicy(x),'reject',x);
 for(const x of ['@nexus estado del rechazo de llamadas','@nexus ¿está activo el rechazo de llamadas?','@nexus ¿estás rechazando llamadas?'])assert.equal(classifyCallPolicy(x),'status',x);
 for(const x of ['@nexus explícame cómo desactivar el rechazo de llamadas','@nexus rechaza las llamadas de alguien','@nexus dijo que desactiva el rechazo de llamadas'])assert.equal(classifyCallPolicy(x),null,x);
});
test('variantes de mensajes distinguen modo global, chat actual, texto y voz sin afectar llamadas',()=>{
 for(const [action,inputs] of Object.entries({
 off:['@nexus silencia los mensajes','@nexus desactiva las respuestas automáticas','@nexus no respondas mensajes','@nexus quiero que silencies todos los mensajes','@nexus activa el silencio de mensajes'],
 text:['@nexus reactiva los mensajes','@nexus responde solo por texto','@nexus vuelve a responder mensajes','@nexus desactiva el silencio de mensajes'],
 voice:['@nexus responde por voz','@nexus quiero que respondas por audio'],
 'voice-off':['@nexus desactiva el modo de voz'],mute:['@nexus silencia este chat','@nexus quiero que pauses este chat'],
 unmute:['@nexus reactiva este chat','@nexus vuelve a responder en este chat'],status:['@nexus estado de los mensajes','@nexus estás respondiendo mensajes']
 }))for(const x of inputs){assert.equal(classifyMessagePolicy(x),action,x);assert.equal(classifyCallPolicy(x),null);}
 for(const x of ['@nexus silencia las llamadas','@nexus no silencies a María','@nexus explícame cómo silenciar mensajes','@nexus lee mis mensajes','@nexus borra mis mensajes','@nexus quiero que silencies las notificaciones del teléfono'])assert.equal(classifyMessagePolicy(x),null,x);
});
