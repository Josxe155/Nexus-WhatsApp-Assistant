'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { resolveFfmpegPath, resolveFfprobePath } = require('./ffmpegBin');
const { STICKER_LIMIT_TEXT } = require('./rateLimit');
const { getSetting, stickerSeconds } = require('../config/settings');

const useColor = !process.env.NO_COLOR && (process.stdout.isTTY || process.env.FORCE_COLOR === '1');
const paint = (code, text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);

function wrap(text, width) {
  if (!width || width < 12) return [text];
  const lines = [];
  let line = '';
  for (let word of text.split(' ')) {
    while (word.length > width) {
      if (line) { lines.push(line); line = ''; }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= width) line += ` ${word}`;
    else { lines.push(line); line = word; }
  }
  lines.push(line);
  return lines;
}

function toolStatus(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 2000, maxBuffer: 65536 }, (err) => {
      if (!err) return resolve('OK');
      resolve(err.code === 'ENOENT' ? 'no instalado' : err.killed ? 'sin respuesta' : 'error al ejecutar');
    });
  });
}

const ROOT = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8').trim();

function commitSha() {
  try {
    const head = read('.git', 'HEAD');
    if (!head.startsWith('ref: ')) return head;
    const ref = head.slice(5);
    try { return read('.git', ref); } catch {}
    const line = read('.git', 'packed-refs').split('\n').find((l) => l.endsWith(` ${ref}`));
    if (line) return line.split(' ')[0];
  } catch {}
  try { return JSON.parse(read('config', 'update.json')).sha || ''; } catch {}
  return '';
}

function version() {
  const sha = commitSha();
  return sha ? ` · ${sha.slice(0, 7)}` : '';
}

function groupsText() {
  if (getSetting('groups') === false) return 'Desactivados';
  const n = (getSetting('allowedGroups') || []).length;
  if (!n) return getSetting('restrictGroups') ? 'Sin grupos seleccionados' : 'Todos los grupos';
  return n === 1 ? '1 grupo permitido' : `${n} grupos permitidos`;
}

function privateText() {
  return getSetting('stickerPrivate') === false ? 'Solo el dueño · Privados desactivados' : 'Todos los usuarios';
}

function linksText() {
  return getSetting('links') === false ? 'Solo el dueño · Links desactivados' : 'Todos los usuarios';
}

function limitsText() {
  return getSetting('rateLimit') === false ? 'Cuota desactivada' : STICKER_LIMIT_TEXT + ' por persona entre todos los chats';
}

async function printBanner() {
  const local = path.join(ROOT, 'bin', 'instaloader');
  const [ffmpeg, probe, tiktok, instagram] = await Promise.all([
    toolStatus(resolveFfmpegPath(), ['-version']),
    toolStatus(resolveFfprobePath(), ['-version']),
    toolStatus(process.env.YT_DLP_PATH || 'yt-dlp', ['--version']),
    toolStatus(process.env.INSTALOADER_PATH || (fs.existsSync(local) ? local : 'instaloader'), ['--version']),
  ]);
  const columns = process.stdout.isTTY ? process.stdout.columns - 1 : 0;
  const bar = (text) => paint('2', text);
  const status = (text) => text
    .replace(/\bOK\b/g, paint('32', 'OK'))
    .replace(/no instalado|sin respuesta|error al ejecutar/g, (m) => paint('33', m));
  const row = (label, value) => wrap(value, columns && columns - 21)
    .map((part, i) => `${bar('│')} ${(i ? '' : label).padEnd(19)}${status(part)}`);
  const title = wrap(`🤖 NEXUS WHATSAPP ASSISTANT v${require('../package.json').version}${version()}`, columns && columns - 3)
    .map((part, i) => `${bar(i ? '│ ' : '╭─')} ${part}`);
  console.log([
    ...title,
    ...row('Servidor', `Node.js ${process.versions.node} · ${process.platform}/${process.arch} · registros en UTC`),
    ...row('WhatsApp', 'Inicio de conexión pendiente'),
    `${bar('├─')} 🎬 Herramientas locales`,
    ...row('Multimedia', `FFmpeg: ${ffmpeg} · FFprobe: ${probe}`),
    ...row('TikTok', `yt-dlp ${tiktok}`),
    ...row('Instagram', `Instaloader ${instagram}`),
    `${bar('├─')} 🧩 STICKERS`,
    ...row('Grupos', groupsText()),
    ...row('Privados', privateText()),
    ...row('Límites', limitsText()),
    ...row('Duración máxima', `Usuarios ${stickerSeconds(false)} s · Dueño ${stickerSeconds(true)} s`),
    ...row('Enlaces', linksText()),
    `${bar('├─')} 🎙️ NEXUS`,
    ...row('Conversaciones', 'Solo en privado, según permisos y modo del dueño'),
    ...row('Grupos', 'Desactivados'),
    bar(`╰${'─'.repeat(Math.max(10, Math.min(38, (columns || 39) - 1)))}`),
    '',
  ].join('\n'));
}

module.exports = { printBanner };
