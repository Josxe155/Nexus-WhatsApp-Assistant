'use strict';

const { stripVTControlCharacters } = require('node:util');

const sections = new Map([
  ['IA', 'NEXUS'], ['NWA', 'NEXUS'], ['Protección', 'NEXUS'],
  ['Controles', 'NEXUS'], ['WhatsApp', 'WHATSAPP'], ['Llamadas', 'WHATSAPP'],
  ['sendLimiter', 'ENVÍOS'], ['ffmpegQueue', 'MULTIMEDIA'], ['tempCleaner', 'LIMPIEZA'],
  ['Inicio', 'ARRANQUE'], ['Servicios', 'SERVICIOS'], ['Stickers', 'STICKERS'],
  ['Firebase', 'FIREBASE'], ['Salud', 'SALUD'], ['TTS', 'NEXUS'],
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
  if (tag === 'Comando' && body.startsWith('#')) {
    const [command, result, elapsed] = body.split(' | ');
    const section = stickers.has(command) ? 'STICKERS' : /^#(?:chat|ai|voz|tts|bot)$/.test(command) ? 'NEXUS' : 'COMANDOS';
    const action = result === 'completado' ? 'procesado' : result || 'bloqueado por límite';
    return [section, [command, action, elapsed].filter(Boolean).join(' · ')];
  }
  if (stickers.has(tag) || tag === 's-name' || tag === '#sticker') return ['STICKERS', message];
  if (sections.has(tag)) return [sections.get(tag), body];
  if (/WhatsApp|conexión|vinculación|^QR nuevo/i.test(message)) return ['WHATSAPP', message];
  return ['SISTEMA', message];
}

const icons = new Map([
  ['NEXUS', ['🎙️', 35]], ['STICKERS', ['🧩', 32]], ['WHATSAPP', ['📱', 32]],
  ['FIREBASE', ['🔥', 33]], ['MULTIMEDIA', ['🎬', 36]], ['SALUD', ['💓', 35]],
  ['COMANDOS', ['⌨️', 36]], ['ARRANQUE', ['🚀', 36]],
]);

function consoleVisible(info) {
  if (info.fileOnly) return false;
  if (info.level !== 'info' || process.env.NEXUS_CONSOLE_VERBOSE === '1') return true;
  return !/^\[(?:ffmpegQueue|sendLimiter|tempCleaner)\]|^\[NWA\] (?:Lote privado|Lote multimedia|Mensaje privado|Memoria Firestore)|^\[Comando\] #[^ ]+ \| completado \|/.test(info.message);
}

function formatConsole(info, now = new Date(), color = !process.env.NO_COLOR && (process.stdout.isTTY || process.env.FORCE_COLOR === '1')) {
  const time = now.toISOString().slice(0, 19).replace('T', ' ');
  const [label, code] = levels[info.level] || [info.level.toUpperCase(), 37];
  const badge = color ? `\x1b[${code}m[${label}]\x1b[0m` : `[${label}]`;
  const [section, text] = classify(clean(info.message ?? info.stack ?? 'Sin descripción'));
  const summary = text.split(/\s+at (?:\S+ \(|\/|node:)/)[0];
  const [icon, accent] = icons.get(section) || ['•', 37];
  const area = `${icon} [${section}]`;
  const header = color ? `\x1b[${accent}m${area}\x1b[0m` : area;
  return `[${time} UTC] ${badge} ${header} ${summary.length > 400 ? summary.slice(0, 399) + '…' : summary}`;
}

module.exports = { formatConsole, consoleVisible };
