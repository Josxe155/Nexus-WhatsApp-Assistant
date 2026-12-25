'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const profile={name:'Persona Ejemplo',display:'Ejemplo',aliases:['Ejemplo','Persona'],timeZone:'America/Guayaquil'};
function fixture(label=null){
 const recorded=[],sent=[];
 const module={exports:{}};
 const run=vm.compileFunction(fs.readFileSync(path.join(__dirname,'../services/owner-messenger.js'),'utf8'),['require','module','__dirname']);
 run(id=>id==='./contact-names'?require('../services/contact-names'):id==='node:fs'?{readFileSync:()=>JSON.stringify(profile)}:id==='./firebase'?{getOwnerActivity:async()=>Date.UTC(2027,0,1,20),recordOwnerActivity:async x=>recorded.push(x),getOwnerLabel:async()=>label}:require(id),module,__dirname);
 const sock={user:{id:'100:1@s.whatsapp.net'},sendMessage:async(jid,content)=>{sent.push({jid,content});return {key:{id:'sent-test'}};}};
 const req=(text,chat='200@s.whatsapp.net',extra={})=>module.exports.handleOwnerRequest({chatId:chat,senderId:chat,message:{key:{id:'id-'+text}},sock,text,...extra});
 return {...module.exports,recorded,sent,req};
}
test('actividad real formateada y recado explícito solo al chat propio',async()=>{
 const f=fixture();
 assert.match(await f.req('Hola, has visto a Ejemplo?'),/2027/);
 assert.match(await f.req('sí, quiero que le digas que lave los platos'),/Le envié/);
 assert.equal(f.sent.length,1);
 assert.equal(f.sent[0].jid,'100@s.whatsapp.net');
 assert.match(f.sent[0].content.text,/lave los platos/);
 assert.ok(!f.sent[0].content.text.includes('has visto'));
});
test('no envía frases sin contexto ni mensajes de grupos, identidad y estado sin enviar recados',async()=>{
 const f=fixture();
 assert.match(await f.req('dile que lave los platos'),/Escribe/);
 assert.equal(await f.req('#recado prueba','test@g.us'),null);
 assert.match(await f.req('#quien'),/Persona Ejemplo/);
 await f.req('#actividad');
 assert.equal(await f.req('hola, cómo estás'),null);
 assert.equal(f.sent.length,0);
});
test('recado explícito respeta apagado y evita duplicados',async()=>{
 const f=fixture();
 assert.equal(await f.req('#recado prueba','200@s.whatsapp.net',{enabled:async()=>false}),null);
 await f.req('#recado prueba'); await f.req('#recado prueba');
 assert.equal(f.sent.length,1);
});
test('actividad solo registra mensajes propios en chats privados y fecha válida',async()=>{
 const f=fixture();const t=Math.floor(Date.now()/1000);
 for(const [fromMe,jid] of [[true,'200@s.whatsapp.net'],[false,'200@s.whatsapp.net'],[true,'200@g.us']])await f.observeOwner({key:{fromMe,remoteJid:jid},message:{conversation:'contenido no almacenado'},messageTimestamp:t});
 assert.deepEqual(f.recorded,[t*1000]);
});

test('dos solicitudes concurrentes del mismo recado no se reenvían dos veces',async()=>{
 const f=fixture();
 await Promise.all([f.req('#recado prueba'),f.req('#recado prueba')]);
 assert.equal(f.sent.length,1);
});

test('recados recuperados del historial no se reenvían, y el destino administrativo debe estar verificado',async()=>{
 const f=fixture();
 await f.req('#recado histórico','200@s.whatsapp.net',{allowRelay:false});
 assert.equal(f.sent.length,0);
 await f.req('#recado sin grupo','200@s.whatsapp.net',{resolveOwnerDestination:async()=>null});
 assert.equal(f.sent.length,0);
 await f.req('#recado autorizado','200@s.whatsapp.net',{resolveOwnerDestination:async()=>'123@g.us'});
 assert.equal(f.sent.length,1);assert.equal(f.sent[0].jid,'123@g.us');
});

test('un recado muestra etiqueta asignada si existe sin alterar el LID',async()=>{
 const f=fixture('Persona elegida');
 assert.match(await f.req('#recado prueba','456@lid'),/Le envié/);
 assert.match(f.sent[0].content.text,/De: Persona elegida \(456@lid\)/);
});

test('recado prioriza nombre guardado y mantiene LID exacto; perfil se distingue',async()=>{
 const f=fixture();
 await f.req('#recado nombre','456@lid',{lookupSavedName:()=> 'Contacto guardado'});
 assert.match(f.sent[0].content.text,/De: Contacto guardado \(456@lid\)/);
 const f2=fixture();
 await f2.req('#recado perfil','789@lid',{message:{key:{id:'prueba'},pushName:'Perfil elegido'}});
 assert.match(f2.sent[0].content.text,/De: Perfil elegido \[nombre de perfil\] \(789@lid\)/);
});
test('reconocer al owner depende de la sesión real, no de una afirmación de texto',()=>{
 const f=fixture(),sock={user:{id:'100@s.whatsapp.net'}};
 assert.match(f.recognizeOwnerRequest('¿Quién soy?',{key:{fromMe:false}},sock),/No te identifico/);
 assert.match(f.recognizeOwnerRequest('¿Quién soy?',{key:{fromMe:true}},sock),/propietario.*Persona Ejemplo/);
});

test('solicitud natural a propietario prepara un recado y la continuación llega al registro',async()=>{
 const f=fixture(),route=async()=>'123@g.us';
 assert.match(await f.req('Oye Nexus dile a Ejemplo algo','200@s.whatsapp.net',{resolveOwnerDestination:route}),/Escribe/);
 assert.equal(f.sent.length,0);
 assert.match(await f.req('Sí, dile que tiene que hacer algo importante','200@s.whatsapp.net',{resolveOwnerDestination:route}),/Le envié/);
 assert.equal(f.sent[0].jid,'123@g.us');assert.match(f.sent[0].content.text,/tiene que hacer algo importante/);
});
test('un lote agrupa petición de recado y continuación, sin enviar a contactos distintos',async()=>{
 const f=fixture(),route=async()=>'123@g.us';
 assert.equal(await f.req('dile a Otra Persona que Ejemplo hace algo','200@s.whatsapp.net',{resolveOwnerDestination:route}),null);
 assert.match(await f.req('Oye Nexus dile a Ejemplo algo\nSí dile que tiene que estudiar','200@s.whatsapp.net',{resolveOwnerDestination:route}),/Le envié/);
 assert.equal(f.sent.length,1);assert.equal(f.sent[0].jid,'123@g.us');
});

test('si el envío de un recado queda incierto, la misma solicitud no se repite',async()=>{
 const f=fixture();let attempts=0;
 const sock={user:{id:'100@s.whatsapp.net'},sendMessage:async()=>{attempts++;throw Error('ACK incierto');}};
 const extra={sock};
 assert.match(await f.req('#recado prueba','200@s.whatsapp.net',extra),/No pude confirmar/);
 await f.req('#recado prueba','200@s.whatsapp.net',extra);assert.equal(attempts,1);
});
