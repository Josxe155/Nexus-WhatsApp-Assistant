'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {directedAttack,createToleranceTracker,toleranceNotice,stripRepeatedGreeting,repeatedAnswer}=require('../services/tolerance');
test('detecta insultos directos y no puntúa conversación, citas ni broma',()=>{
 for(const v of ['@Nexus putito','Nexus eres idiota','come mrd','hdpt','eres un pendejo'])assert.ok(directedAttack(v,{directed:true}),v);
 for(const v of ['qué significa hdpt','«come mrd»','jajaja come mrd','mi amigo está diciendo putito','Estoy en la mrd','Vrg, qué risa','hola'])assert.equal(directedAttack(v,{directed:true}),null,v);
 assert.equal(directedAttack('come mrd'),null);
});
test('avisa los umbrales una sola vez por chat; no cuenta duplicados ni mezcla personas',()=>{
 let now=0;const tracker=createToleranceTracker({now:()=>now}),milestones=[];
 for(let i=1;i<=20;i++){const attempt={id:'m'+i,reason:'directo'};const r=tracker.record('chatA',[attempt]);milestones.push(...r.milestones);assert.equal(r.score,i*5);assert.equal(tracker.record('chatA',[attempt]).hit,false);}
 assert.deepEqual(milestones,[5,15,25,50,75,100]);
 assert.equal(tracker.record('chatB',[{id:'b',reason:'directo'}]).score,5);
 assert.equal(tracker.record('chatA',[{id:'new',reason:'directo'}]).score,100);
 now+=3600001;assert.deepEqual(tracker.record('chatA',[{id:'after',reason:'directo'}]).milestones,[5]);
});
test('reporte privado muestra nombre, porcentaje, motivo y niveles cruzados sin copiar texto original',()=>{
 const report=toleranceNotice({chatId:'123@lid',name:'Contacto de prueba',score:25,milestones:[15,25],reason:'insulto directo'});
 assert.match(report,/CONTADOR DE TOLERANCIA/);assert.match(report,/Contacto de prueba/);assert.match(report,/25%/);assert.match(report,/Motivo: insulto directo/);assert.match(report,/15%, 25%/);
 assert.equal(toleranceNotice({chatId:'123@g.us',score:5,milestones:[5],reason:'x'}),null);
});
test('continuación de tema no repite saludo ni resultado sin petición explícita',()=>{
 assert.equal(stripRepeatedGreeting('¡Hola! Aquí tienes la respuesta.',{continued:true,current:'continúa'}),'Aquí tienes la respuesta.');
 assert.equal(stripRepeatedGreeting('Hola, ¿qué tal?',{continued:false,current:'hola'}),'Hola, ¿qué tal?');
 const history=[{role:'assistant',content:'Respuesta única.'}];
 assert.equal(repeatedAnswer('Respuesta única!',history,'otra cosa'),true);assert.equal(repeatedAnswer('Respuesta única!',history,'repítelo'),false);assert.equal(repeatedAnswer('Nueva respuesta',history,'hola'),false);
});
