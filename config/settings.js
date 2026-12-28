const fs = require('fs');
const path = require('path');

const SETTINGS_FILE = path.join(__dirname, 'settings.json');
const STICKER_SECONDS = { min: 5, max: 30, owner: 30, member: 12 };
const DEFAULTS = {
  groups: true, private: true, rateLimit: false, allowedGroups: [], restrictGroups: false, packName: '𝐍𝐞𝐱𝐮𝐬 𝐀𝐬𝐬𝐢𝐬𝐭𝐚𝐧𝐭', packAuthor: 'Nexus',
  stickerSeconds: STICKER_SECONDS.owner, longForAll: false,
};

const BACKUP = SETTINGS_FILE + '.bak';

function validate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !['groups', 'private', 'rateLimit'].every(key => typeof data[key] === 'boolean') ||
      (data.stickerPrivate !== undefined && typeof data.stickerPrivate !== 'boolean') ||
      (data.restrictGroups !== undefined && typeof data.restrictGroups !== 'boolean') ||
      !Array.isArray(data.allowedGroups) ||
      !data.allowedGroups.every(id => typeof id === 'string' && id.endsWith('@g.us'))) {
    throw new Error('Ajustes de acceso inválidos');
  }
  return { ...DEFAULTS, ...data };
}

function writeAtomic(file, value) {
  const temp = file + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600, flush: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function load() {
  let missing = 0;
  for (const file of [SETTINGS_FILE, BACKUP]) {
    let value;
    try {
      value = validate(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (error) {
      if (error.code === 'ENOENT') missing++;
      continue;
    }
    if (file === BACKUP) console.warn('[Ajustes] Recuperando copia de seguridad.');
    try {
      writeAtomic(file === BACKUP ? SETTINGS_FILE : BACKUP, value);
    } catch {
      console.warn('[Ajustes] No se pudo sincronizar la copia de seguridad.');
    }
    return value;
  }
  if (missing === 2) return { ...DEFAULTS, allowedGroups: [] };
  console.warn('[Ajustes] Configuración dañada. Acceso restringido hasta su reparación.');
  return { ...DEFAULTS, groups: false, private: false, rateLimit: true, allowedGroups: [] };
}

let settings = load();

function save(next) {
  const validated = validate(next);
  writeAtomic(SETTINGS_FILE, validated);
  settings = validated;
  try {
    writeAtomic(BACKUP, validated);
  } catch {
    // Una copia antigua podría reabrir permisos revocados.
    fs.rmSync(BACKUP, { force: true });
    console.warn('[Ajustes] Cambios guardados sin copia de seguridad.');
  }
}

function getSetting(name) {
  if (name === 'stickerPrivate') return settings.stickerPrivate ?? settings.private;
  return settings[name];
}

function setSetting(name, value) {
  save({ ...settings, [name]: value });
}

function allowGroup(id) {
  if (settings.allowedGroups.includes(id)) return false;
  save({ ...settings, restrictGroups: true, allowedGroups: [...settings.allowedGroups, id] });
  return true;
}

function removeGroup(id) {
  if (!settings.allowedGroups.includes(id)) return false;
  save({ ...settings, restrictGroups: true, allowedGroups: settings.allowedGroups.filter(group => group !== id) });
  return true;
}

function allowAllGroups() {
  save({ ...settings, restrictGroups: false, allowedGroups: [] });
}

function isChatAllowed(isGroup, chatId) {
  if (!isGroup) return getSetting('stickerPrivate') !== false;
  if (settings.groups === false) return false;
  return (!settings.restrictGroups && !settings.allowedGroups.length) || settings.allowedGroups.includes(chatId);
}

function ownerStickerSeconds() {
  const n = Number(settings.stickerSeconds);
  return Number.isInteger(n) && n >= STICKER_SECONDS.min && n <= STICKER_SECONDS.max ? n : STICKER_SECONDS.owner;
}

function stickerSeconds(owner) {
  const own = ownerStickerSeconds();
  if (owner || settings.longForAll === true) return own;
  return Math.min(own, STICKER_SECONDS.member);
}

module.exports = {
  getSetting, setSetting, allowGroup, removeGroup, allowAllGroups, isChatAllowed, STICKER_SECONDS, stickerSeconds,
};
