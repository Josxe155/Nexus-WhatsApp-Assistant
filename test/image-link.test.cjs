'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const dns = require('node:dns');
const sharp = require('sharp');
const { downloadLink, parseLinkBody, missingToolMsg } = require('../utils/linkMedia');
const stickers = require('../plugins/stickers');
const url = 'https://media.example/photo?size=256';

function mockImage(t, bytes, type='image/png', statusCode=200) {
  t.mock.method(https, 'get', (href, opts, callback) => {
    assert.equal(href, url);
    const response = Readable.from([bytes]);
    response.statusCode = statusCode;
    response.headers = {'content-type':type};
    callback(response);
    return new EventEmitter();
  });
}
const sample = () => sharp({create:{width:120,height:60,channels:3,background:'red'}});

test('#s completo entrega un WebP de 512 px con bordes transparentes y metadatos', async t=>{
  mockImage(t, await sample().png().toBuffer());
  const body = '#s '+url+' completo';
  assert.deepEqual(parseLinkBody(body), {body:'#s',full:true});
  assert.equal(await missingToolMsg(url),null);
  const sent=[], replies=[];
  await stickers.handler({key:{remoteJid:'123@lid',id:'test'},message:{conversation:body}},
    {sendMessage:async (_,payload)=>{sent.push(payload);return {key:{id:'sent'}};}}, text=>replies.push(text));
  assert.deepEqual(replies,[]);
  const sticker = sent.find(p=>p.sticker).sticker;
  const meta = await sharp(sticker).metadata();
  assert.deepEqual([meta.format,meta.width,meta.height,meta.hasAlpha],['webp',512,512,true]);
  assert.ok(sticker.includes(Buffer.from('sticker-pack-name')));
  assert.equal(sent.at(-1).react.text,'✅');
});

for (const format of ['jpeg','webp']) {
  test('convierte y recorta '+format, async t=>{
    mockImage(t,await sample()[format]().toBuffer(),'image/'+format);
    const {webp} = await downloadLink(url);
    const meta = await sharp(webp).metadata();
    assert.deepEqual([meta.format,meta.width,meta.height],['webp',512,512]);
    assert.ok(webp.length<=280*1024);
  });
}

test('rechaza direcciones locales, credenciales y DNS privado',async t=>{
  for (const address of ['http://media.example/a','https://127.0.0.1/a','https://[::1]/','https://user@media.example/']) {
    await assert.rejects(downloadLink(address));
  }
  t.mock.method(dns,'lookup',(_,opts,cb)=>cb(null,[{address:'192.168.1.1',family:4}]));
  await assert.rejects(downloadLink(url),/Imagen no disponible/);
});

for (const [name, data, status] of [
  ['redirección',Buffer.alloc(1),302],
  ['contenido falso',Buffer.from('<html>'),200],
  ['más de 8 MiB sin Content-Length',Buffer.alloc(8*1024*1024+1),200],
]) {
  test('rechaza '+name,async t=>{
    mockImage(t,data,'image/png',status);
    await assert.rejects(downloadLink(url),/Imagen no disponible/);
  });
}

test('el sticker sin confirmación no recibe visto ni se contabiliza como entregado', async t => {
  mockImage(t, await sample().png().toBuffer());
  const sent = [], replies = [];
  const sock = { sendMessage: async (_jid, content) => { sent.push(content); return undefined; } };
  const result = await stickers.handler({ key: { remoteJid: '123@lid', id: 'pending' }, message: { conversation: '#s ' + url } },
    sock, text => replies.push(text));
  assert.notEqual(result, true);
  assert.equal(sent.some(item => item.react?.text === '✅'), false);
  assert.equal(sent.at(-1).react.text, '⚠️');
  assert.match(replies[0], /Envío sin confirmar/);
});
