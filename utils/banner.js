'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { resolveFfmpegPath } = require('./ffmpegBin');
const { getSetting } = require('../config/settings');

const useColor = !!process.stdout.isTTY && !process.env.NO_COLOR;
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
    execFile(file, args, { timeout: 15000 }, (err) => {
      if (!err) return resolve('OK');
      resolve(err.code === 'ENOENT' ? 'no instalado' : 'sin respuesta');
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
  return getSetting('rateLimit') === false ? '10 comandos / 10 s por persona' : 'Activados';
}

async function printBanner() {
  const ffmpeg = await toolStatus(resolveFfmpegPath(), ['-version']);
  const columns = process.stdout.isTTY ? process.stdout.columns - 1 : 0;
  const bar = (text) => paint('2', text);
  const status = (text) => text
    .replace(/\bOK\b/g, paint('32', 'OK'))
    .replace(/no instalado|sin respuesta/g, (m) => paint('33', m));
  const row = (label, value) => wrap(value, columns && columns - 21)
    .map((part, i) => `${bar('│')} ${(i ? '' : label).padEnd(19)}${status(part)}`);
  const title = wrap(`NEXUS WHATSAPP ASSISTANT${version()}`, columns && columns - 3)
    .map((part, i) => `${bar(i ? '│ ' : '╭─')} ${part}`);
  console.log([
    ...title,
    ...row('Runtime', `Node.js ${process.versions.node}`),
    ...row('Dispositivo', 'Nexus'),
    ...row('Motor multimedia', `ffmpeg: ${ffmpeg}`),
    `${bar('├─')} Creador de stickers`,
    ...row('Grupos', groupsText()),
    ...row('Privados', privateText()),
    ...row('Límites', limitsText()),
    ...row('Stickers links', linksText()),
    bar(`╰${'─'.repeat(Math.max(10, Math.min(38, (columns || 39) - 1)))}`),
    '',
  ].join('\n'));
}

module.exports = { printBanner };
