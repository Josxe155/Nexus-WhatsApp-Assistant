'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('restaura restricciones, conserva el estado si falla la escritura y limita el acceso si ambas copias fallan', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nwa-settings-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'settings.json');
  const mod = path.join(dir, 'settings.js');
  fs.copyFileSync(require.resolve('../config/settings'), mod);
  function reload() {
    delete require.cache[mod];
    return require(mod);
  }
  let cfg = reload();
  assert.equal(cfg.isChatAllowed(true, '1@g.us'), true);
  cfg.allowGroup('1@g.us');
  cfg.setSetting('private', false);
  cfg.setSetting('rateLimit', true);
  fs.writeFileSync(file, '{');
  cfg = reload();
  assert.equal(cfg.isChatAllowed(true, '2@g.us'), false);
  assert.equal(cfg.isChatAllowed(true, '1@g.us'), true);
  assert.equal(cfg.isChatAllowed(false), false);
  assert.equal(JSON.parse(fs.readFileSync(file)).rateLimit, true);
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.throws(() => cfg.setSetting('private', true));
  assert.equal(cfg.isChatAllowed(false), false);
  fs.writeFileSync(file+'.bak', '{}');
  cfg = reload();
  assert.equal(cfg.isChatAllowed(true, '1@g.us'), false);
  assert.equal(cfg.isChatAllowed(false), false);
  assert.equal(cfg.getSetting('rateLimit'), true);
});
