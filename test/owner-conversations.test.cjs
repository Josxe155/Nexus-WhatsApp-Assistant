'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {classifyOwnerStats,ownerConversationEvent,aggregate,rankedRows,formatOwnerStats}=require('../services/owner-conversations');
const now=Date.now(),self='999@s.whatsapp.net',phone='123@s.whatsapp.net',lid='321@lid',other='456@s.whatsapp.net';
const sock={user:{id:self,lid:'999@lid'}};
function msg(id,jid=phone,alt=lid,fromMe=true,at=now){return {key:{id,remoteJid:jid,remoteJidAlt:alt,fromMe},messageTimestamp:at,message:{conversation:'contenido privado'}}}
const event=(id,jid,alt)=>ownerConversationEvent(msg(id,jid,alt),sock,{body:'contenido privado',now});
test('estadísticas reconocen petición natural personal y comandos exactos',()=>{
 for(const query of ['#conversaciones','#estadisticas','@Nexus, ¿con quién hablo más?','mis chats más frecuentes','dime mis estadísticas','con quién converso más'])assert.equal(classifyOwnerStats(query),true,query);
 for(const query of ['hola','crea una encuesta','¿cuál es tu nombre?','estadísticas del mundial'])assert.equal(classifyOwnerStats(query),false,query);
});
test('solo cuenta mensajes manuales nuevos de la cuenta vinculada; nunca incluye contenido',()=>{
 const e=event('manual',phone,lid);
 assert.ok(e);assert.deepEqual(e.ids,[phone,lid]);assert.equal(e.at,now);
 assert.doesNotMatch(JSON.stringify(e),/contenido privado|manual/);
 for(const [m,opts] of [[msg('otro',phone,lid,false),{}],[msg('auto'),{quotedBot:true}],[msg('auto'),{body:'*Nexus* Respuesta'}],[msg('cmd'),{body:'#on'}],[msg('cmd'),{body:'@Nexus hola'}],[msg('self',self,null),{}],[msg('grupo','123@g.us',null),{}],[msg('old',phone,lid,true,now-180000),{}]])assert.equal(ownerConversationEvent(m,sock,{body:'hola',now,...opts}),null);
});
test('la misma identificación solo cuenta una vez y fusiona el LID con el número conocido',()=>{
 let rows=aggregate(null,event('m1',lid,null));
 rows=aggregate(rows,event('m2',phone,lid));
 assert.equal(aggregate(rows,event('m2',lid,phone)),undefined);
 rows=aggregate(rows,event('m3',other,null));
 const ranked=rankedRows(rows);
 assert.deepEqual(ranked[0].ids,[phone,lid]);assert.equal(ranked[0].count,2);assert.equal(ranked[1].count,1);
});
test('el reporte oculta conversaciones silenciadas, nombra identificadores disponibles y no inventa cercanía',async()=>{
 let rows=aggregate(null,event('m1',phone,lid));rows=aggregate(rows,event('m2',other,null));
 const result=await formatOwnerStats(rows,{lookup:(...ids)=>ids.includes(phone)?'Persona de prueba':null,allowed:async ids=>!ids.includes(other)});
 assert.match(result,/Persona de prueba/);assert.match(result,/321@lid/);assert.doesNotMatch(result,/456@s.whatsapp.net/);assert.match(result,/ni infiero cercanía/);
 const empty=await formatOwnerStats(rows,{allowed:async()=>false});assert.match(empty,/Todavía no tengo/);
});
test('limita identidades recientes sin almacenar mensajes',()=>{
 let rows={};
 for(let i=0;i<205;i++){let e=event('m'+i,String(i+2000)+'@lid',null);e.at=now+i;rows=aggregate(rows,e);}
 assert.equal(Object.keys(rows).length,200);assert.ok(rankedRows(rows).every(r=>r.count===1));assert.doesNotMatch(JSON.stringify(rows),/contenido privado/);
});
