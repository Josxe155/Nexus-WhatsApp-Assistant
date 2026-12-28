'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const fs = require('node:fs/promises');
const { canonicalVideo } = require('../utils/tiktok');
const { isAllowedLink, downloadLink, missingToolMsg, parseLinkBody } = require('../utils/linkMedia');

const long = 'https://www.tiktok.com/@ejemplo/video/7111111111111111111';
const short = 'https://vm.tiktok.com/Zabcd1234/';
test('acepta enlaces compartidos de TikTok y quita parámetros de seguimiento', async () => {
  for (const url of [long, short, 'https://vt.tiktok.com/Zabcd1234/', 'https://www.tiktok.com/t/Zabcd1234/']) {
    assert.equal(isAllowedLink(url), true);
    assert.equal(canonicalVideo(url+'?share_id=123#foo'), url);
    assert.equal(await missingToolMsg(url), null);
    assert.deepEqual(parseLinkBody('#s '+url+' completo "Hola"'), {body:'#s "Hola"',full:true});
  }
  assert.equal(canonicalVideo(long.replace('www.', 'm.')), long);
});

test('rechaza perfiles, directos, álbumes y credenciales antes de abrir yt-dlp', async t => {
  const spawn = t.mock.method(childProcess,'spawn',()=>assert.fail());
  for (const url of [long.split('/video')[0], long.replace('video','photo'), long.replace('video/7111111111111111111','live'),
    short.replace('https:', 'http:'), short.replace('vm.', 'name@vm.'), short.replace('.com/', '.com:8443/')]) {
    assert.equal(isAllowedLink(url),false);
    await assert.rejects(downloadLink(url),e=>e.userMsg.includes('video público'));
  }
  assert.equal(spawn.mock.callCount(),0);
});

function fakeDownload(t, chunks, code) {
  return t.mock.method(childProcess, 'spawn', () => {
    const child = new EventEmitter();
    child.stdout = Readable.from(chunks);
    child.kill = () => child.emit('close',null);
    child.stdout.once('end',()=>child.emit('close',code));
    return child;
  });
}

test('entrega el archivo a la ruta de video sin exponer parámetros a yt-dlp',async t=>{
  const spawn = fakeDownload(t,[Buffer.from('video')],0);
  const result = await downloadLink(short+'?share_id=123');
  t.after(()=>fs.unlink(result.file));
  assert.equal(result.isVideo,true);
  assert.equal(await fs.readFile(result.file,'utf8'),'video');
  const [,args] = spawn.mock.calls[0].arguments;
  assert.deepEqual(args.slice(-2),['--',short]);
  assert.ok(args.includes('--no-playlist') && args.includes('TikTok,vm.tiktok'));
});

test('descarta los videos incompletos',async t=>{
  fakeDownload(t,[Buffer.from('parcial')],1);
  await assert.rejects(downloadLink(long),e=>e.userMsg.includes('público'));
});

test('aplica el límite incluso si se desconoce el tamaño de la descarga',async t=>{
  fakeDownload(t,Array(51).fill(Buffer.alloc(1024*1024)),0);
  await assert.rejects(downloadLink(short),e=>e.userMsg.includes('50 MiB'));
});

test('#s con enlace de TikTok adjunta audio Opus al sticker animado', async t => {
  const { resolveFfmpegPath, resolveFfprobePath } = require('../utils/ffmpegBin');
  for (const bin of [resolveFfmpegPath(), resolveFfprobePath()]) {
    if (childProcess.spawnSync(bin, ['-version']).error?.code === 'ENOENT') {
      return t.skip('Requiere FFmpeg y FFprobe');
    }
  }
  const plugin = require('../plugins/stickers');
  const video = childProcess.execFileSync(resolveFfmpegPath(), [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=128x96:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'mpeg4',
    '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
  ]);
  fakeDownload(t, [video], 0);
  const sent = [], replies = [];
  const sock = { sendMessage: async (_, content) => { sent.push(content); return {key:{id:'sent'}}; } };
  await plugin.handler({key:{remoteJid:'123@lid',id:'sample'},message:{conversation:'#s '+short}},
    sock, text => replies.push(text));
  assert.deepEqual(replies, []);
  const payload = sent.find(item => item.sticker);
  assert.ok(payload?.sticker.includes(Buffer.from('ANIM')));
  assert.ok(payload.sound?.includes(Buffer.from('OpusHead')));
  assert.equal(sent.at(-1).react.text, '✅');
});
