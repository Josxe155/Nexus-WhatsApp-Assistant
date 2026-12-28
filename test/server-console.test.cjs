'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatConsole } = require('../utils/serverConsole');

const now = new Date('2026-03-01T01:23:45Z');
const line = (message, level = 'info') => formatConsole({ message, level }, now, false);

test('la consola separa stickers, chat, conexión y herramientas', () => {
  assert.equal(line('[Comando] #s | completado | 782 ms'),
    '[2026-03-01 01:23:45 UTC] [INFO] 🧩 [STICKERS] #s · procesado · 782 ms');
  assert.match(line('[Comando] #s'), /#s · bloqueado por límite$/);
  assert.match(line('[NWA] Mensaje privado'), /\[NEXUS\] Mensaje privado/);
  assert.match(line('[WhatsApp] Conectado'), /\[WHATSAPP\] Conectado/);
  assert.match(line('[ffmpegQueue] Espera', 'warn'), /\[AVISO\] 🎬 \[MULTIMEDIA\] Espera/);
});

test('oculta identificadores y credenciales en pantalla sin modificar el evento', () => {
  const message = '\x1b[31mError\r\n123:2@s.whatsapp.net 432-123@g.us 777@lid https://test.com/a token=abcd Bearer xyz {"apiKey":"clave"}';
  const info = { message, level: 'error', stack: 'detalle interno' };
  const output = formatConsole(info, now, false);
  assert.doesNotMatch(output, /\x1b|\r|\n|123|432|777|test.com|abcd|xyz|clave|detalle interno/);
  assert.match(output, /\[ERROR\] • \[SISTEMA\] Error/);
  assert.equal(info.message, message);
  assert.equal(info.stack, 'detalle interno');
});

test('resume trazas y limita mensajes extensos en una línea', () => {
  assert.match(line('Error: fallo\n    at handler (/tmp/test.js:5:1)'), /Error: fallo$/);
  assert.match(line('x'.repeat(10000)), / x{399}…$/);
  assert.match(formatConsole({ message: 'OK', level: 'info' }, now, true), /\x1b\[36m/);
});
