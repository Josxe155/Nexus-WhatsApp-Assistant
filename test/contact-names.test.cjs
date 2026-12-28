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

test('el aviso recupera silencios anteriores con agenda y oculta los LID sin datos', async () => {
  const { createHash } = require('node:crypto');
  const { activationWithMuted, muteContact } = require('../services/muted-contacts');
  const contacts = createContactNames();
  const lid = '111111@lid';
  contacts.observe([{ id: lid, phoneNumber: '+584120000001', name: 'Ana de la agenda', notify: 'Perfil de Ana' }]);
  const key = createHash('sha256').update(lid).digest('hex');
  assert.deepEqual(muteContact({ remoteJid: lid }, contacts), {
    jid: lid, phone: '584120000001', name: 'Ana de la agenda',
  });
  const text = await activationWithMuted('voice', async () => [
    { key },
    { jid: lid, name: 'Nombre anterior', phone: '584120000001' },
    { jid: '222222@lid', name: 'Contacto sin teléfono' },
    { key: 'sin coincidencia' },
  ], contacts);
  assert.match(text, /Último modo activo: 🎙️ \*Voz\*/);
  assert.match(text, /Ana de la agenda \(\+584120000001\)/);
  assert.match(text, /Contacto sin teléfono \(número no disponible\)/);
  assert.match(text, /Silencios sin datos de contacto disponibles: 1/);
  assert.equal(text.match(/\+584120000001/g).length, 1);
  assert.doesNotMatch(text, /@lid|Perfil de Ana|Nombre anterior/);
});
