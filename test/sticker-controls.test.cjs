'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkRateLimit } = require('../utils/rateLimit');

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'nwa-menus-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for (const name of ['config','plugins','utils']) fs.mkdirSync(path.join(dir,name));
  for (const file of ['config/settings.js','plugins/owner.js','plugins/menu.js','utils/rateLimit.js']) {
    fs.copyFileSync(path.join(__dirname,'..',file),path.join(dir,file));
  }
  fs.writeFileSync(path.join(dir,'utils/logger.js'),'module.exports=console;');
  const settings = require(path.join(dir,'config/settings'));
  const owner = require(path.join(dir,'plugins/owner'));
  const menu = require(path.join(dir,'plugins/menu'));
  const sock = { groupFetchAllParticipating:async()=>[
    {id:'2@g.us',subject:'Beta'},{id:'1@g.us',subject:'Alfa'}
  ] };
  const run=async (cmd,plugin=owner)=>{
    assert.ok([plugin.command,...plugin.aliases].includes(cmd.split(' ')[0]));
    let result;
    await plugin.handler({key:{fromMe:plugin===owner}},sock,text=>{result=text;},false,cmd);
    return result;
  };
  return {settings,run,menu};
}

test('pausar y reactivar conserva los grupos seleccionados, quitar el último no abre todos',async t=>{
  const {settings,run}=sandbox(t);
  const access=()=>['1@g.us','2@g.us'].map(id=>settings.isChatAllowed(true,id));
  assert.match(await run('#listagrupos'),/1\. Alfa/);
  await run('#grupos off');
  assert.deepEqual(access(),[false,false]);
  assert.match(await run('#permitir 2'),/#grupos on/);
  assert.deepEqual(access(),[false,false]);
  await run('#grupos on');
  assert.deepEqual(access(),[false,true]);
  await run('#quitar 2');
  assert.deepEqual(access(),[false,false]);
  await run('#grupos todos');
  assert.deepEqual(access(),[true,true]);
  assert.equal(settings.isChatAllowed(false),true);
});

test('los menús muestran la configuración vigente y funcionan las variantes de #limites',async t=>{
  const {settings,run,menu}=sandbox(t);
  for (const alias of ['#limite','#limites','#límite','#límites']) {
    assert.match(await run(alias+' on'),/5 por minuto y 15 por hora/);
    assert.equal(settings.getSetting('rateLimit'),true);
    assert.match(await run('#menu',menu),/5 por minuto y 15 por hora/);
    await run(alias+' off');
    assert.equal(settings.getSetting('rateLimit'),false);
    assert.doesNotMatch(await run('#menu',menu),/5 por minuto/);
  }
  await run('#s-links off');
  assert.doesNotMatch(await run('#menu',menu),/#s <link>/);
  await run('#duracion 8');
  assert.match(await run('#duracion'),/Usuarios: hasta 8 s/);
  assert.match(await run('#menu-owner'),/CHATBOT NEXUS[\s\S]*CREADOR DE STICKERS/);
});

test('cuotas móviles por persona, reservas concurrentes, entregas fallidas y apagado',t=>{
  let now=10000000;
  t.mock.method(Date,'now',()=>now);
  const check=(options={})=>checkRateLimit('shared',{sticker:true,reserve:true,...options});
  for(let round=0;round<3;round++){
    const start=now;
    const batch=[];
    for(let i=0;i<5;i++){
      const ticket=check();
      assert.equal(ticket.limited,false);
      batch.push(ticket);
      now+=1100;
    }
    assert.equal(check().reason,round===2?'sticker':'stickerMinute');
    batch.pop().finish(false);
    batch.push(check());
    for(const ticket of batch)ticket.finish(true);
    now=start+66000;
  }
  assert.equal(check().reason,'sticker');
  assert.equal(check({full:false}).limited,false);
  assert.equal(checkRateLimit('another',{sticker:true}).limited,false);
  now=10000000+3600000+5500;
  assert.equal(check().limited,false);
});

test('los permisos y cuotas del creador conservan el ajuste privado previo de Nexus', async t => {
  const {settings,run}=sandbox(t);
  for (const previous of [false,true]) {
    settings.setSetting('private', previous);
    for (const mode of ['on','off']) {
      await run('#privado '+mode);
      await run('#grupos '+mode);
      await run('#limites '+mode);
      assert.equal(settings.isChatAllowed(false),mode==='on');
      assert.equal(settings.getSetting('private'),previous);
    }
  }
});
