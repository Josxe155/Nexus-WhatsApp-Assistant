'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createAdminGroup}=require('../services/admin-group');
const jid='111@g.us',other='222@g.us',me='123@s.whatsapp.net';
function fixture(){
 let bound=null,members=[{id:me}],sent=[],reads=0;
 const db={ref:()=>({get:async()=>({val:()=>bound}),transaction:async fn=>{const result=fn(bound);if(result===undefined)return {committed:false};bound=result;return {committed:true}}})};
 const sock={user:{id:me},groupMetadata:async id=>{reads++;return {id,participants:members}},sendMessage:async(id,content)=>{sent.push({id,content});return {key:{id:'test'}}}};
 const group=createAdminGroup({getDb:async()=>db,logger:{info(){}}});group.attach(sock);
 return {group,sock,sent,reads:()=>reads,setMembers:x=>members=x,setBound:x=>bound=x};
}
test('solo el dueño puede vincular un grupo de un único integrante',async()=>{
 const f=fixture();assert.equal(await f.group.destination(f.sock),null);
 assert.equal(await f.group.register(f.sock,{key:{remoteJid:jid,fromMe:false}}),false);
 f.setMembers([{id:me},{id:'456@s.whatsapp.net'}]);assert.equal(await f.group.register(f.sock,{key:{remoteJid:jid,fromMe:true}}),false);
 f.setMembers([{id:me}]);assert.equal(await f.group.register(f.sock,{key:{remoteJid:jid,fromMe:true}}),true);
 assert.equal(await f.group.destination(f.sock),jid);
 assert.equal(await f.group.register(f.sock,{key:{remoteJid:other,fromMe:true}}),false);
});
test('comprueba participantes sin caché en cada envío y bloquea al entrar otra persona',async()=>{
 const f=fixture();f.setBound(jid);await f.group.send(f.sock,{text:'estado'});
 f.setMembers([{id:me},{id:'456@s.whatsapp.net'}]);
 await assert.rejects(f.group.send(f.sock,{text:'dato privado'}));
 assert.equal(f.sent.length,1);assert.ok(f.reads()>=2);
});
test('sin grupo registrado, sin destino alternativo privado; rechaza otro grupo',async()=>{
 const f=fixture();await assert.rejects(f.group.send(f.sock,{text:'estado'}));
 f.setBound(jid);await assert.rejects(f.group.send(f.sock,{text:'estado'},other));
 assert.equal(f.sent.length,0);
});
