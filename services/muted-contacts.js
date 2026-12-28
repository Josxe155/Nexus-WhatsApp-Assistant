'use strict';

const { createHash } = require('node:crypto');
const { cleanName } = require('./contact-names');
const { number, mappedNumber } = require('./call-policy');
const { formatNexusActivation } = require('../utils/common');

const bare = jid => String(jid || '').replace(/:\d+@/, '@');
const hash = jid => createHash('sha256').update(jid).digest('hex');
const phoneDigits = value => /^\+?[1-9]\d{6,14}$/.test(String(value || '')) ? String(value).replace(/^\+/, '') : null;
const safeName = value => cleanName(value)?.replace(/[\p{Cf}\u2028\u2029]/gu, '').replace(/(?:\d+)?@(?:lid|s\.whatsapp\.net)\b/gi, '').trim() || null;

function muteContact(key, contacts) {
  const jid = bare(key.remoteJid);
  const alternate = bare(key.remoteJidAlt);
  const ids = contacts?.relatedIds?.(jid, alternate) || [jid, alternate];
  return {
    jid,
    phone: [jid, alternate, ...ids].map(number).map(phoneDigits).find(Boolean) || phoneDigits(mappedNumber(jid)) || '',
    name: safeName(contacts?.lookup(...ids)) || '',
  };
}

function describeMutedContacts(entries, contacts, { resolve = mappedNumber } = {}) {
  const known = new Map((contacts?.knownIds?.() || []).map(jid => [hash(jid), jid]));
  const people = new Map();
  let unresolved = 0;
  for (const entry of entries) {
    const jid = entry.jid || known.get(entry.key);
    if (!jid) { unresolved++; continue; }
    const ids = contacts?.relatedIds?.(jid) || [jid];
    const phone = ids.map(number).map(phoneDigits).find(Boolean) || phoneDigits(resolve(jid)) || phoneDigits(entry.phone);
    const name = safeName(contacts?.lookup(...ids, phone && phone + '@s.whatsapp.net')) || safeName(entry.name);
    if (!name && !phone) { unresolved++; continue; }
    const id = phone || jid;
    const previous = people.get(id);
    if (!previous || (!previous.name && name)) people.set(id, { name, phone });
  }
  return { people: [...people.values()].sort((a, b) => (a.name || a.phone).localeCompare(b.name || b.phone, 'es')), unresolved };
}

function formatMutedContacts({ people, unresolved }) {
  const lines = ['🔇 *Contactos silenciados*'];
  if (!people.length && !unresolved) return [...lines, 'No hay contactos silenciados.'].join('\n');
  let shown = 0;
  let length = lines[0].length;
  for (const { name, phone } of people) {
    const line = `• ${name || 'Nombre no disponible'} (${phone ? '+' + phone : 'número no disponible'})`;
    length += line.length + 1;
    if (length > 24000) break;
    lines.push(line);
    shown++;
  }
  if (people.length > shown) lines.push(`… y ${people.length - shown} más.`);
  if (unresolved) lines.push(`📌 Silencios sin datos de contacto disponibles: ${unresolved}.`);
  return lines.join('\n');
}

async function activationWithMuted(mode, readEntries, contacts) {
  let section;
  let timeout;
  try {
    const entries = await Promise.race([readEntries(), new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Tiempo agotado al consultar los silencios')), 3000);
      timeout.unref?.();
    })]);
    section = formatMutedContacts(describeMutedContacts(entries, contacts));
  } catch {
    section = '🔇 *Contactos silenciados*\nNo pude consultar la lista en este momento.';
  } finally {
    clearTimeout(timeout);
  }
  return formatNexusActivation(mode) + '\n\n' + section;
}

module.exports = { activationWithMuted, muteContact };
