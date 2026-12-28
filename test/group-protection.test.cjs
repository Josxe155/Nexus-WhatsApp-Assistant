'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'runtime', 'messages.js'), 'utf8');
const gate = source.split('\n').find(line => line.includes('if (isGroup && (!plugin'));
assert.ok(gate, 'must enforce group protection before assistant fallback');
const shouldProceed = vm.runInNewContext('(isGroup,plugin,assistantPlugin,cmd) => {' + gate + ' return true; }');
const ai = {name:'assistant'};
const command = {name:'command'};
test('groups allow menu and sticker commands only', () => {
 for(const cmd of ['#menu','#s','#sticker','#stiker','#s+a']) assert.equal(shouldProceed(true,command,ai,cmd),true);
 for(const cmd of ['hola','#chat','#ai','#off','#toimg','#help','#menu-owner','#voz','#tts','']) assert.equal(shouldProceed(true,cmd === '#chat'||cmd === '#ai'?ai:cmd==='hola'||cmd===''?undefined:command,ai,cmd),undefined);
 assert.equal(shouldProceed(true,ai,ai,'#menu'),undefined);
});
test('private chat still reaches the original handler', () => {
 assert.equal(shouldProceed(false,undefined,ai,'hola'),true);
 assert.equal(shouldProceed(false,ai,ai,'#chat'),true);
});

test('menú público solo muestra stickers, edición y conversión; firma Nexus al pie',async()=>{
 const {handler}=require('../plugins/menu');let output='';
 for(const owner of [false,true]){
  await handler({},null,async t=>output=t,false,'#menu',owner);
  assert.match(output,/MENÚ DE COMANDOS/);assert.match(output,/#s\+a/);
  assert.match(output,/#toimg/);assert.match(output,/#s-name/);
  assert.ok(output.indexOf('CREAR STICKERS')<output.indexOf('EDITAR Y CONVERTIR'));
  assert.doesNotMatch(output,/@Nexus|#recado|#bio|#on|#off|#voz|#menu-owner|#chat|INTELIGENCIA ARTIFICIAL/);
  assert.match(output,/\*Nexus\*$/);
 }
 await handler({},null,async t=>output=t,true,'#menu',false);
 assert.doesNotMatch(output,/@Nexus|#recado|#bio|#toimg/);assert.match(output,/#s/);
 assert.match(output,/\*Nexus\*$/);
});
