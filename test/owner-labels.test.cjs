'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {parseLabel}=require('../services/owner-labels');
const sock={user:{id:'123@s.whatsapp.net'}};
const message=(quote,participant='123@s.whatsapp.net')=>({key:{remoteJid:'123@g.us'},message:{extendedTextMessage:{contextInfo:{stanzaId:'recado',participant,quotedMessage:{conversation:quote}}}}});
test('etiqueta de recado propio conserva el identificador de contacto y etiqueta libre',()=>{
 const m=message('📩 *Recado para ti*\nDe: 456@lid\n\nEjemplo\n\n— Nexus');
 assert.deepEqual(parseLabel('#etiqueta Persona Ejemplo',m,sock),{jid:'456@lid',label:'Persona Ejemplo'});
 assert.deepEqual(parseLabel('#etiqueta Nombre nuevo',message('📩 *Recado para ti*\nDe: Persona Ejemplo (456@lid)\n\nEjemplo'),sock),{jid:'456@lid',label:'Nombre nuevo'});
 assert.equal(parseLabel('#etiqueta Nombre',message('📩 *Recado para ti*\nDe: 456@lid','789@s.whatsapp.net'),sock),null);
});
test('etiqueta explícita exige un ID y nombre válidos, sin inyección de líneas',()=>{
 assert.deepEqual(parseLabel('#etiqueta 456@lid | Persona 2',{},sock),{jid:'456@lid',label:'Persona 2'});
 assert.equal(parseLabel('#etiqueta 456@g.us | Persona',{},sock),null);
 assert.equal(parseLabel('#etiqueta 456@lid | Nombre\nDe: otro',{},sock),null);
});
