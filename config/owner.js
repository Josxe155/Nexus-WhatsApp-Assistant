const fs = require('fs');
const path = require('path');
const config = require('../config');

const OWNERS_FILE = path.join(__dirname, 'owners.json');

const cleanNumber = (n) => String(n || '').replace(/\D/g, '');

function loadSaved() {
  try {
    const list = JSON.parse(fs.readFileSync(OWNERS_FILE, 'utf8'));
    return Array.isArray(list) ? list.map(cleanNumber).filter(Boolean) : [];
  } catch {
    return [];
  }
}

const saved = loadSaved();
const OWNERS = [...new Set([
  ...saved,
  ...(Array.isArray(config.OWNER_NUMBERS) ? config.OWNER_NUMBERS : String(config.OWNER_NUMBERS || '').split(',')).map(cleanNumber).filter(Boolean),
])];

function addOwner(number) {
  const n = cleanNumber(number);
  if (!n || saved.includes(n)) return;
  saved.push(n);
  if (!OWNERS.includes(n)) OWNERS.push(n);
  fs.writeFileSync(OWNERS_FILE, JSON.stringify(saved, null, 2));
}

function isOwner(senderId) {
  const normalized = cleanNumber(String(senderId || '').split('@')[0].split(':')[0]);
  return !!normalized && OWNERS.includes(normalized);
}

const AUTH_DIR = path.join(__dirname, '..', 'baileys_auth_info');

/** Número real detrás de un LID (WhatsApp oculta el número), según el mapeo que guarda Baileys. */
const LID_MISS_TTL = 60 * 1000;
const MAX_LID_CACHE = 2000;
const lidCache = new Map();

function phoneFromLid(jid) {
  const s = String(jid || '');
  if (!s.endsWith('@lid')) return null;
  const lid = cleanNumber(s.split('@')[0].split(':')[0]);
  if (!lid) return null;
  const hit = lidCache.get(lid);
  if (hit && (hit.phone || Date.now() - hit.at < LID_MISS_TTL)) return hit.phone;
  let phone = null;
  try {
    phone = cleanNumber(JSON.parse(fs.readFileSync(path.join(AUTH_DIR, `lid-mapping-${lid}_reverse.json`), 'utf8'))) || null;
  } catch {}
  lidCache.delete(lid);
  lidCache.set(lid, { phone, at: Date.now() });
  if (lidCache.size > MAX_LID_CACHE) lidCache.delete(lidCache.keys().next().value);
  return phone;
}

/**
 * ¿El mensaje es de un dueño? Revisa el remitente, su JID alterno (número real cuando
 * WhatsApp manda un LID) y, si hace falta, el mapeo LID → número de la sesión.
 */
function isOwnerMessage(key, senderId) {
  if (!OWNERS.length) return false;
  const candidates = [senderId, key?.participantAlt, key?.remoteJidAlt, key?.senderPn];
  return candidates.some((c) => c && isOwner(c)) || isOwner(phoneFromLid(senderId));
}

module.exports = { OWNERS, isOwner, isOwnerMessage, addOwner };
