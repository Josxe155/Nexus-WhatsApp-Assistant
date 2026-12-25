'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {createContactNames}=require('../services/contact-names');
test('nombre guardado por la cuenta disponible para LID y JID alterno, nunca confundir con perfil',()=>{
 const c=createContactNames({max:5});
 c.observe([{id:'123@lid',phoneNumber:'456@s.whatsapp.net',name:'Nombre de agenda',notify:'Nombre de perfil'}]);
 assert.equal(c.lookup('123@lid'),'Nombre de agenda');
 assert.equal(c.lookup('456@s.whatsapp.net'),'Nombre de agenda');
 c.observe([{id:'123@lid',notify:'Otro perfil'}]);
 assert.equal(c.lookup('123@lid'),'Nombre de agenda');
 assert.equal(c.lookup('999@lid'),null);
});
