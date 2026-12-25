'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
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

test('menú de IA privado sin anunciar generación visual y apartado IA oculto en grupos',async()=>{
 const {handler}=require('../plugins/menu');let output='';
 await handler({},null,async t=>output=t,false,'#menu',true);
 assert.match(output,/@Nexus/);assert.match(output,/#bio/);assert.doesNotMatch(output,/Crear una imagen real/);
 await handler({},null,async t=>output=t,true,'#menu',false);
 assert.doesNotMatch(output,/@Nexus|#recado|#bio/);assert.match(output,/#s/);
});
