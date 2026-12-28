'use strict';

const { stripVTControlCharacters } = require('node:util');

const sections = new Map([
  ['IA', 'NEXUS CHAT'], ['NWA', 'NEXUS CHAT'], ['Protección', 'NEXUS CHAT'],
  ['Controles', 'NEXUS CHAT'], ['WhatsApp', 'WHATSAPP'], ['Llamadas', 'WHATSAPP'],
  ['sendLimiter', 'ENVÍOS'], ['ffmpegQueue', 'MULTIMEDIA'], ['tempCleaner', 'LIMPIEZA'],
  ['Inicio', 'ARRANQUE'], ['Servicios', 'SERVICIOS'], ['Stickers', 'STICKERS'],
  ['Firebase', 'FIREBASE'],
]);
const stickers = new Set(['#s', '#s+a', '#s-audio', '#s-name', '#sr', '#cmp3',
  '#toimg', '#tomp4', '#recortar', '#menu', '#grupos']);
const levels = { info: ['INFO', 36], warn: ['AVISO', 33], error: ['ERROR', 31] };

function clean(value) {
  return stripVTControlCharacters(String(value))
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .replace(/https?:\/\/\S+/gi, '[enlace]')
    .replace(/[\w.:-]+@(?:s\.whatsapp\.net|g\.us|lid|c\.us)\b/gi, '[chat]')
    .replace(/\bBearer\s+[^\s",}]+/gi, 'Bearer [oculto]')
    .replace(/((?:token|api[_-]?key|password|secret)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[oculto]')
    .trim();
}

function classify(message) {
  const [, tag, body] = message.match(/^\[([^\]]+)\]\s*(.*)$/) || [];
  if (tag === 'Comando') {
    const [command, result, elapsed] = body.split(' | ');
    const section = stickers.has(command) ? 'STICKERS' : 'COMANDOS';
    const action = result === 'completado' ? 'procesado' : result || 'bloqueado por límite';
    return [section, [command, action, elapsed].filter(Boolean).join(' · ')];
  }
  if (stickers.has(tag) || tag === 's-name' || tag === '#sticker') return ['STICKERS', message];
  if (sections.has(tag)) return [sections.get(tag), body];
  if (/WhatsApp|conexión|vinculación|^QR nuevo/i.test(message)) return ['WHATSAPP', message];
  return ['SISTEMA', message];
}

function formatConsole(info, now = new Date(), color = process.stdout.isTTY && !process.env.NO_COLOR) {
  const time = now.toISOString().slice(0, 19).replace('T', ' ');
  const [label, code] = levels[info.level] || [info.level.toUpperCase(), 37];
  const badge = color ? `\x1b[${code}m[${label}]\x1b[0m` : `[${label}]`;
  const [section, text] = classify(clean(info.message ?? info.stack ?? 'Sin descripción'));
  const summary = text.split(/\s+at (?:\S+ \(|\/|node:)/)[0];
  return `[${time} UTC] ${badge} [${section}] ${summary.length > 400 ? summary.slice(0, 399) + '…' : summary}`;
}

module.exports = { formatConsole };
