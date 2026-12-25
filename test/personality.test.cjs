'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {isNexusMention,stripNexusMention}=require('../services/invocation');
test('detecta invocaciones escritas, mayúsculas, puntuación y caracteres invisibles sin activar palabras parciales',()=>{
 for(const value of ['@Nexus','@nexus hola','\u200b@NeXuS! hola','＠Nexus, hola','@Nexus @nexus hola'])assert.ok(isNexusMention(value),value);
 for(const value of ['hola @Nexus','@Nexus123','Nexus','@nexusito'])assert.equal(isNexusMention(value),false,value);
 assert.equal(stripNexusMention('@Nexus @nexus, ¿hola?'),'hola?');
});
test('personalidad compartida reconoce abreviaturas sin cambiar permisos ni inventar emociones',async()=>{
 const {conPersonalidadNexus}=await import('../src/modulos/personalidad.js');
 const prompt=conPersonalidadNexus('Sistema base');
 assert.ok(prompt.startsWith('Sistema base'));for(const part of ['vrg','mrd','hdpt','empático','No te ofendas','no insultes primero','no modifica permisos','Coma mrd usted'])assert.match(prompt,new RegExp(part,'i'));
});

test('réplica exacta solo para insulto breve dirigido a Nexus, nunca cita o pregunta',()=>{
 const {directRetort}=require('../services/nwa-chatbot');
 assert.equal(directRetort('Come mrd',{directed:true,limitReached:true}),'Coma mrd usted');
 assert.equal(directRetort('@nexus, COME MRD!',{directed:true,limitReached:true}),'Coma mrd usted');
 assert.equal(directRetort('Come mrd',{directed:false}),null);
 assert.equal(directRetort('Come mrd',{directed:true,limitReached:false}),null);
 assert.equal(directRetort('Come mrd',{directed:true,single:false,limitReached:true}),null);
 assert.equal(directRetort('¿Qué significa come mrd?',{directed:true,limitReached:true}),null);
 assert.equal(directRetort('«Come mrd»',{directed:true,limitReached:true}),null);
});

test('el tono se adapta por turno y no por identidad; texto y visión comparten la política',async()=>{
 const {estiloConversacionalNexus}=await import('../src/modulos/personalidad.js');
 const {construirGemini,construirOpenRouter}=await import('../src/apis/vision.js');
 for(const part of ['CADA turno','ESTE chat','sea owner o no','si habla formal','si está bromeando','si está triste','cambia contigo','No cambies aleatoriamente','No imites agresividad'])assert.ok(estiloConversacionalNexus.includes(part),part);
 const input={tipo:'imagen',buffer:Buffer.from('fixture'),mimeType:'image/png',pregunta:'Una mala noticia',conversational:true};
 for(const prompt of [construirGemini(input).contents[0].parts[0].text,construirOpenRouter(input).messages[0].content[0].text]){
   assert.ok(prompt.includes(estiloConversacionalNexus));assert.match(prompt,/idioma del mensaje actual/);assert.match(prompt,/Una mala noticia/);
 }
});
