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
 assert.ok(prompt.startsWith('Sistema base'));for(const part of ['vrg','mrd','hdpt','empático','No te ofendas','no insultes primero','no modifica permisos'])assert.match(prompt,new RegExp(part,'i'));
});
