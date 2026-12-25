'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseAction,executeAction,emojiOne}=require('../services/chat-actions');
const {parseContactIntent,handleContactApproval,isContactConfirmation,requestContactFromPeer}=require('../services/contact-approval');
const {cleanOutput,createOwnAudit}=require('../services/own-message-audit');
const owner='900@s.whatsapp.net',peer='800@s.whatsapp.net';
function fixture(){
 const sent=[],replies=[],tracked=[];
 const sock={user:{id:owner},sendMessage:async(jid,content)=>{sent.push({jid,content});return {key:{id:'output-'+sent.length}}}};
 const reply=async text=>{replies.push(text);return {key:{id:'reply-'+replies.length}}};
 return {sock,sent,replies,tracked,reply,registerSent:(jid,id,type)=>tracked.push({jid,id,type})};
}
const quote=(id,fromMe=true,participant=owner,quotedMessage={conversation:'*Nexus* mensaje'})=>({key:{id:'new',fromMe},message:{extendedTextMessage:{text:'OK',contextInfo:{stanzaId:id,participant,quotedMessage}}}});
test('encuesta privada natural, sin hashtag, nunca en grupos',async()=>{
 const f=fixture(),action=parseAction('crea una encuesta de ¿Qué prefieres? | A | B');
 await executeAction({...f,action,chatId:'grupo@g.us'});assert.equal(f.sent.length,0);
 await executeAction({...f,action,chatId:peer,allow:()=>true});
 assert.equal(f.sent[0].jid,peer);assert.deepEqual(f.sent[0].content.poll.values,['A','B']);
 assert.equal(f.tracked[0].type,'poll');
});
test('reacción requiere un emoji y una cita, no un destino elegido',async()=>{
 const f=fixture();
 assert.equal(emojiOne('👍🏽'),true);assert.equal(emojiOne('hola'),false);
 await executeAction({...f,action:parseAction('reacciona con 👍🏽'),chatId:peer,message:quote('before',false,peer),allow:()=>true});
 assert.equal(f.sent[0].content.react.key.remoteJid,peer);
 assert.equal(f.sent[0].content.react.key.id,'before');
});
test('edición y retirada solo operan sobre la IA verificada, no mensajes del dueño',async()=>{
 const f=fixture(),message=quote('bot-only');
 await executeAction({...f,action:parseAction('retira tu mensaje'),chatId:peer,message,owner:true,allow:()=>true,canRecall:()=>false});
 assert.equal(f.sent.length,0);
 await executeAction({...f,action:parseAction('edita tu mensaje: correcto'),chatId:peer,message,owner:true,allow:()=>true,canRecall:()=>true});
 assert.deepEqual(f.sent[0].content.edit,{remoteJid:peer,id:'bot-only',fromMe:true});
 await executeAction({...f,action:parseAction('retira tu mensaje'),chatId:peer,message,owner:true,allow:()=>true,canRecall:()=>true});
 assert.deepEqual(f.sent[1].content.delete,{remoteJid:peer,id:'bot-only',fromMe:true});
});
test('contacto solo se entrega tras OK del dueño citando su confirmación concreta',async()=>{
 const f=fixture(),message={key:{fromMe:true,id:'intent'}};
 const text='Nexus, quiero enviar el contacto de Ana (+593 900 000 000) a Luis (+593 911 111 111) por permiso de Ana';
 assert.ok(parseContactIntent(text));
 await handleContactApproval({...f,message,text,chatId:owner,owner:true});
 assert.equal(f.sent.length,0);assert.match(f.replies[0],/Confirmar tarjeta/);
 assert.equal(isContactConfirmation({message:quote('incorrecto'),text:'OK',sock:f.sock,chatId:owner}),false);
 await handleContactApproval({...f,message:quote('reply-1'),text:'OK',chatId:owner,owner:true});
 assert.equal(f.sent.length,1);assert.equal(f.sent[0].jid,('5939'+'11111111'+'@s.whatsapp.net'));
 assert.match(f.sent[0].content.contacts.contacts[0].vcard,/FN:Ana/);
 await handleContactApproval({...f,message:quote('reply-1'),text:'OK',chatId:owner,owner:true});assert.equal(f.sent.length,1);
});
test('contacto cancelado y solicitante ajeno nunca reciben tarjeta',async()=>{
 const f=fixture(),text='envía contacto Ana | +593900000000 | +593911111111 | cita';
 await handleContactApproval({...f,message:{key:{fromMe:false}},text,chatId:peer,owner:false});
 assert.equal(f.sent.length,0);
 await handleContactApproval({...f,message:{key:{fromMe:true}},text,chatId:owner,owner:true});
 const id='reply-'+f.replies.length;
 await handleContactApproval({...f,message:quote(id),text:'NO',chatId:owner,owner:true});
 assert.equal(f.sent.length,0);
 await handleContactApproval({...f,message:quote(id),text:'OK',chatId:owner,owner:true});assert.equal(f.sent.length,0);
});
test('ubicación estática propia no genera ningún mensaje de ubicación a terceros',async()=>{
 const f=fixture(),action=parseAction('muestra la ubicación exacta'),message=quote('pin',true,owner,{locationMessage:{degreesLatitude:-3.44,degreesLongitude:-79.95}});
 await executeAction({...f,action,chatId:peer,message,owner:true});
 assert.doesNotMatch(f.replies[0],/-3\.44/);assert.equal(f.sent.length,0);
 await executeAction({...f,action,chatId:owner,message,owner:true});
 assert.match(f.replies[1],/-3\.440000/);assert.equal(f.sent.length,0);
});
test('autoauditoría retira únicamente la copia propia y envía registro privado',async()=>{
 const f=fixture(),audit=createOwnAudit(),expected='*Nexus* una respuesta',base={...f,chatId:peer,sourceId:'incoming',expected,canRecall:()=>true,logger:{info(){},warn(){}}};
 await audit({...base,sent:{key:{id:'first'},message:{conversation:expected}}});
 await audit({...base,sent:{key:{id:'second'},message:{conversation:expected}}});
 assert.deepEqual(f.sent[0].content.delete,{remoteJid:peer,id:'second',fromMe:true});
 assert.equal(f.sent[1].jid,owner);assert.match(f.sent[1].content.text,/duplicada/);
 assert.equal(cleanOutput('test '+('gsk_'+'x'.repeat(24))),'test [dato protegido]');
});

test('encuestas administrativas requieren dueño, grupo autorizado y envío verificado',async()=>{
 const f=fixture(),action=parseAction('crea una encuesta de ¿Qué prefieres? | A | B'),chatId='123@g.us';
 await executeAction({...f,action,chatId,owner:true,message:{key:{fromMe:true}}});
 assert.equal(f.sent.length,0);
 await executeAction({...f,action,chatId,owner:true,adminAuthorized:true,message:{key:{fromMe:false}}});
 assert.equal(f.sent.length,0);
 await executeAction({...f,action,chatId,owner:true,adminAuthorized:true,message:{key:{fromMe:true}},allow:()=>true,enabled:async()=>true,sendAction:c=>f.sock.sendMessage(chatId,c)});
 assert.equal(f.sent[0].jid,chatId);
});

test('variantes naturales de reacción producen el emoji nativo y aceptan este mensaje explícito',async()=>{
 const f=fixture();
 const action=parseAction('¿Puedes reaccionar a este mensaje con un corazón?');
 assert.deepEqual(action,{type:'reaction',emoji:'❤️',current:true});
 await executeAction({...f,action,chatId:peer,message:{key:{remoteJid:peer,id:'current',fromMe:false}},allow:()=>true});
 assert.equal(f.sent[0].content.react.text,'❤️');
 assert.equal(f.sent[0].content.react.key.id,'current');assert.equal(f.replies.length,0);
 assert.equal(parseAction('quiero que reacciones a este mensaje').emoji,'👍');
});

test('retirada con verificación asíncrona solo sobre respuesta propia citada',async()=>{
 const f=fixture(),action=parseAction('¿Puedes eliminar este mensaje?'),message=quote('bot-proof');
 assert.equal(action.type,'recall');
 await executeAction({...f,action,chatId:peer,message,owner:true,allow:()=>true,canRecall:async()=>false});
 assert.equal(f.sent.length,0);
 await executeAction({...f,action,chatId:peer,message,owner:true,allow:()=>true,canRecall:async()=>true});
 assert.equal(f.sent[0].content.delete.id,'bot-proof');
});

test('formato WhatsApp convierte negrita, encabezados y tachado sin modificar código',()=>{
 const {formatWhatsAppText}=require('../services/own-message-audit');
 const source='## **Análisis**\n**Ganaste** y __bien__. ~~error~~\n[Fuente](https://example.invalid)\n'+String.fromCharCode(96).repeat(3)+'js\nconst x = 2 ** 3;\n'+String.fromCharCode(96).repeat(3);
 const out=formatWhatsAppText(source);
 assert.ok(out.startsWith('*Análisis*'));
 assert.match(out,/\*Ganaste\* y \*bien\*\. ~error~/);
 assert.match(out,/Fuente: https:\/\/example.invalid/);
 assert.match(out,/const x = 2 \*\* 3;/);
 assert.doesNotMatch(out,/##|\*\*Ganaste/);
});

test('solicitud ajena pide autorización en registro y nunca comparte una tarjeta antes de OK citado del dueño',async()=>{
 const f=fixture(),group='123@g.us',requester='456@lid';
 const action=parseAction('pásame el contacto de Persona Ejemplo');
 assert.equal(action.type,'contact-request');
 await requestContactFromPeer({...f,action,chatId:requester,message:{key:{fromMe:false}},resolveOwnerDestination:async()=>group});
 assert.equal(f.sent.length,1);assert.equal(f.sent[0].jid,group);
 assert.match(f.sent[0].content.text,/Solicitud de contacto/);assert.equal(f.sent[0].content.contacts,undefined);
 await requestContactFromPeer({...f,action:parseAction('pídele la autorización'),chatId:requester,message:{key:{fromMe:false}},resolveOwnerDestination:async()=>group});
 assert.equal(f.sent.length,1);assert.match(f.replies.at(-1),/Ya solicité/);
 const approval=quote('output-1');
 assert.equal(isContactConfirmation({message:quote('output-1',false),text:'OK +593900000000',sock:f.sock,chatId:group,adminAuthorized:true}),false);
 await handleContactApproval({...f,message:approval,text:'OK',chatId:group,owner:true,adminAuthorized:true});
 assert.equal(f.sent.length,1);assert.match(f.replies.at(-1),/No consta un número/);
 await handleContactApproval({...f,message:approval,text:'OK +593900000000',chatId:group,owner:true,adminAuthorized:true});
 assert.equal(f.sent.length,2);assert.equal(f.sent[1].jid,requester);assert.ok(f.sent[1].content.contacts);
 await handleContactApproval({...f,message:approval,text:'OK +593900000000',chatId:group,owner:true,adminAuthorized:true});
 assert.equal(f.sent.length,2);
});

test('encuestas en lenguaje natural no requieren separador de barras',async()=>{
 const f=fixture();
 const action=parseAction('Ah ya entonces crea una encuesta de qué prefieres gato o perros');
 assert.equal(action.type,'poll');assert.deepEqual(action.options,['gato','perros']);
 assert.match(action.question,/qué prefieres/i);
 await executeAction({...f,action,chatId:peer,allow:()=>true});
 assert.deepEqual(f.sent[0].content.poll.values,['gato','perros']);assert.equal(f.replies.length,0);
 assert.deepEqual(parseAction('crea una encuesta de ¿Cuál es tu color favorito? rojo, azul o verde').options,['rojo','azul','verde']);
 assert.deepEqual(parseAction('crea una encuesta de ¿Qué prefieres? gato, perro o pez').options,['gato','perro','pez']);
});

test('encuesta plural y solicitud de contacto en lenguaje natural reconocido',()=>{
 const poll=parseAction('haz una encuesta de qué prefieren las personas los perros o los gatos');
 assert.deepEqual(poll.options,['los perros','los gatos']);
 assert.equal(poll.question,'¿qué prefieren las personas?');
 const request=parseAction('quiero que me envíes el contacto de Persona Ejemplo');
 assert.equal(request.type,'contact-request');assert.equal(request.name,'Persona Ejemplo');
 assert.equal(parseAction('pídele verificación a la persona propietaria').type,'contact-request-followup');
});

test('tarjeta autorizada convierte un celular local ecuatoriano a +593 y no inventa país ambiguo',async()=>{
 const f=fixture(),group='124@g.us',requester='457@lid';
 await requestContactFromPeer({...f,action:parseAction('pásame el contacto de Persona Ejemplo'),chatId:requester,message:{key:{fromMe:false}},resolveOwnerDestination:async()=>group});
 const approval=quote('output-1');
 await handleContactApproval({...f,message:approval,text:'OK 0123456789',chatId:group,owner:true,adminAuthorized:true});
 assert.equal(f.sent.length,1);
 await handleContactApproval({...f,message:approval,text:'OK 0900000000',chatId:group,owner:true,adminAuthorized:true});
 assert.equal(f.sent.length,2);
 assert.match(f.sent[1].content.contacts.contacts[0].vcard,/waid=593900000000:\+593900000000/);
});

test('corrige país de tarjeta citada solo tras autorización nueva y retira únicamente la tarjeta propia',async()=>{
 const {handleCountryCorrection,countryCorrection,nationalNumber}=require('../services/contact-approval');
 const f=fixture(),group='125@g.us',chatId='458@lid';
 const quoted=quote('previous-card',false,owner,{contactMessage:{displayName:'Persona Ejemplo'}});
 for(const [country,code] of [['Ecuador','EC'],['Venezuela','VE'],['Guatemala','GT'],['Japón','JP'],['Alemania','DE']]){
  assert.equal(countryCorrection('No, la persona es de '+country,quoted).country,code);
 }
 const params={...f,chatId, message:quoted,text:'la persona es de Guatemala',resolveOwnerDestination:async()=>group};
 await handleCountryCorrection({...params,canRecall:async()=>false});assert.equal(f.sent.length,0);
 await handleCountryCorrection({...params,canRecall:async(_c,_i,op)=>op==='contact'});assert.equal(f.sent.length,1);
 assert.match(f.sent[0].content.text,/Guatemala.*502/);
 const approval=quote('output-1');
 await handleContactApproval({...f,message:approval,text:'OK +593900000000',chatId:group,owner:true,adminAuthorized:true});assert.equal(f.sent.length,1);
 await handleContactApproval({...f,message:approval,text:'OK +50255555555',chatId:group,owner:true,adminAuthorized:true});assert.equal(f.sent.length,3);
 assert.match(f.sent[1].content.contacts.contacts[0].vcard,/\+50255555555/);
 assert.deepEqual(f.sent[2].content.delete,{remoteJid:chatId,id:'previous-card',fromMe:true});
 assert.equal(nationalNumber('04121234567','VE'),'584121234567');
});

test('un país ya autorizado en la tarjeta citada no exige una segunda aprobación',async()=>{
 const {handleCountryCorrection}=require('../services/contact-approval');
 const f=fixture(),chatId='459@lid';
 const message=quote('already-authorized',false,owner,{contactMessage:{displayName:'Persona Ejemplo'}});
 await handleCountryCorrection({...f,message,text:'la persona es de Ecuador',chatId,canRecall:async(_j,id,op)=>id==='already-authorized'&&['contact','contact:EC'].includes(op),resolveOwnerDestination:async()=>'126@g.us'});
 assert.equal(f.sent.length,0);
 assert.match(f.replies[0],/No hace falta otra autorización/);
});

test('OK con número explícito nunca autoriza accidentalmente el número anterior',()=>{
 const {approvedNumber}=require('../services/contact-approval');
 assert.equal(approvedNumber({number:'593900000000'},undefined),'593900000000');
 assert.equal(approvedNumber({number:'593900000000'},'+50255555555'),'50255555555');
 assert.equal(approvedNumber({number:'593900000000'},'0123456789'),null);
 assert.equal(approvedNumber({number:'593900000000'},'+999123456789'),null);
});
test('respuestas legítimas idénticas a dos consultas diferentes no son retiradas',async()=>{
 const f=fixture(),audit=createOwnAudit(),expected='*Nexus* Hola',base={...f,chatId:peer,expected,canRecall:()=>true,logger:{info(){},warn(){}}};
 await audit({...base,sourceId:'a',sent:{key:{id:'one'},message:{conversation:expected}}});
 await audit({...base,sourceId:'b',sent:{key:{id:'two'},message:{conversation:expected}}});
 assert.equal(f.sent.length,0);
 await audit({...base,sourceId:'a',sent:{key:{id:'copy'},message:{conversation:expected}}});
 assert.equal(f.sent[0].content.delete.id,'copy');
});

test('silenciar antes de que se confirme la ruta impide enviar solicitud de contacto',async()=>{
 const f=fixture(),chatId='469@lid';
 await requestContactFromPeer({...f,action:parseAction('pásame el contacto de Persona Ejemplo'),chatId,message:{key:{fromMe:false}},resolveOwnerDestination:async()=>'127@g.us',enabled:async()=>false});
 assert.equal(f.sent.length,0);
});
