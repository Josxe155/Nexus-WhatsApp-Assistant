const logger = require('../utils/logger');
const {
  getSetting, setSetting, allowGroup, removeGroup, allowAllGroups, STICKER_SECONDS, stickerSeconds,
} = require('../config/settings');

const { STICKER_LIMIT_TEXT } = require('../utils/rateLimit');

const OPTIONS = {
  '#privado': {
    key: 'stickerPrivate',
    name: 'stickers en privado',
    on: '*✅ Stickers privados activados*\n\nLos usuarios pueden crear stickers en privado.',
    off: '*✅ Stickers privados desactivados*\n\nLos usuarios no podrán utilizar el creador en privado. Como dueño, puedes seguir utilizándolo.',
    states: ['Activo ✅', 'Inactivo ❌'],
    already: {
      on: '*ⓘ Sin cambios*\n\nEl creador ya estaba activado en privado.',
      off: '*ⓘ Sin cambios*\n\nEl creador ya estaba desactivado en privado.',
    },
  },
  '#s-links': {
    key: 'links',
    name: 'stickers desde links',
    on: '*✅ Links activados*\n\nLos usuarios pueden volver a crear stickers desde links.',
    off: '*✅ Links desactivados*\n\nLos usuarios ya no podrán crear stickers desde links. Como dueño, puedes seguir utilizándolos.',
    states: ['Activo ✅', 'Inactivo ❌'],
    already: {
      on: '*ⓘ Sin cambios*\n\nLos stickers desde links ya estaban activados.',
      off: '*ⓘ Sin cambios*\n\nLos stickers desde links ya estaban desactivados.',
    },
  },
};

function optionStatus(cmd, opt, on) {
  return [
    `*⚙️ Estado de ${opt.name}*`,
    `› Estado: ${opt.states[on ? 0 : 1]}`,
    '',
    `› \`${cmd} on\` — Activar.`,
    `› \`${cmd} off\` — Desactivar.`,
  ].join('\n');
}

async function fetchGroups(sock) {
  const all = Object.values(await sock.groupFetchAllParticipating());
  return all
    .map((g) => ({ id: g.id, name: g.subject || 'Sin nombre' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

function groupStatus() {
  const count = getSetting('allowedGroups').length;
  const selection = count ? `${count} grupo(s) seleccionado(s)` :
    getSetting('restrictGroups') ? 'ningún grupo seleccionado' : 'todos los grupos';
  return `Stickers en grupos: ${getSetting('groups') ? 'ON' : 'OFF'} · ${selection}.`;
}

function limitsStatus() {
  const on = getSetting('rateLimit');
  return [
    `Límites de stickers: ${on ? 'ON' : 'OFF'}.`,
    on ? `Cada persona puede crear ${STICKER_LIMIT_TEXT} entre todos los chats.` :
      'Sin cuota de stickers. Se mantiene la protección de 10 comandos por persona cada 10 segundos.',
    'Usa `#limites on` o `#limites off`.',
  ].join('\n');
}

async function listGroups(sock, reply) {
  const groups = await fetchGroups(sock);
  if (!groups.length) return reply('El bot no pertenece a ningún grupo.');
  const allowed = getSetting('allowedGroups');
  const all = !getSetting('restrictGroups') && !allowed.length;
  const lines = groups.map((g, i) => `${i + 1}. ${g.name}${all || allowed.includes(g.id) ? ' ✅' : ''}`);
  return reply(['*GRUPOS DEL CREADOR DE STICKERS*', groupStatus(), ...lines, '',
    '✅ Seleccionado. Solo funciona con `#grupos on`.',
    'Elige por número con `#permitir 2` o `#quitar 2`.',
    'La primera selección restringe los stickers a los grupos elegidos.',
  ].join('\n'));
}

async function changeGroup(sock, reply, cmd, arg) {
  if (!/^[1-9]\d*$/.test(arg || '')) return reply(`Usa \`${cmd} 2\`. Consulta los números con \`#listagrupos\`.`, { failed: true });
  const group = (await fetchGroups(sock))[Number(arg) - 1];
  if (!group) return reply('Grupo no encontrado. Consulta `#listagrupos`.', { failed: true });
  const add = cmd === '#permitir';
  const changed = add ? allowGroup(group.id) : removeGroup(group.id);
  const lines = [changed ? `${group.name}: ${add ? 'añadido a' : 'retirado de'} la selección de stickers.` :
    `${group.name}: ${add ? 'ya estaba seleccionado' : 'no estaba en la selección'}.`, groupStatus()];
  if (!getSetting('groups')) lines.push('La selección está guardada. Actívala con `#grupos on`.');
  if (!getSetting('allowedGroups').length) lines.push('Usa `#permitir 2` para seleccionar un grupo o `#grupos todos` para permitirlos todos.');
  return reply(lines.join('\n'));
}

function adminMenu(linked) {
  return [
    '*NEXUS · MENÚ DEL DUEÑO*',
    ...(linked ? ['', '*CHATBOT NEXUS · SOLO PRIVADOS*',
      'El chatbot permanece apagado en todos los grupos.',
      '• #on / #off — Activar Nexus en el modo guardado o apagar respuestas automáticas.',
      '• #voz on / #voz off — Activar voz o volver a texto.',
      '• #mute / #unmute — Silenciar o reactivar el chat privado actual.',
      'Si vinculaste el registro administrativo, usa allí los controles globales.'] : []),
    '', '*CREADOR DE STICKERS*', groupStatus(),
    '• #grupos on / #grupos off — Activar o pausar los grupos sin borrar la selección.',
    '• #listagrupos — Consultar los números de los grupos.',
    '• #permitir 2 — Permitir el grupo 2. La primera selección excluye a los demás.',
    '• #quitar 2 — Retirar el grupo 2. Si era el último, ninguno queda permitido.',
    '• #grupos todos — Restablecer la selección a todos.',
    '• #privado on / #privado off — Acceso al creador en privado.',
    '• #s-links on / #s-links off — Stickers desde enlaces.',
    '• #paquete "nombre" "autor" — Personalizar los stickers.',
    '• #duracion 20 — Ajustar segundos. Usa #duracion para consultar.',
    '', limitsStatus(),
  ].join('\n');
}

const MAX_PACK_TEXT = 60;

const PACK_USAGE = [
  '',
  '╭─「 *PAQUETE DE STICKERS* 」',
  '╰─ _Personalización predeterminada_',
  '',
  '*Nombre y autor:*',
  '`#paquete "nombre" "autor"`',
  '_Ejemplo:_ `#paquete "Mis stickers" "Juan"`',
  '',
  '*Autor automático (nombre de quien crea el sticker):*',
  '`#paquete "Mis stickers" +n`',
  '',
  '*Sin autor:*',
  '`#paquete "Mis stickers"`',
  '',
  '*Restablecer valores predeterminados:*',
  '`#paquete reset`',
].join('\n');

const NAME_EMPTY = '*⚠️ Nombre vacío*\n\nEl nombre del paquete no puede quedar vacío.';
const NAME_TOO_LONG = `*⚠️ Nombre demasiado largo*\n\nEl nombre del paquete admite hasta ${MAX_PACK_TEXT} letras.`;
const packSaved = (name, author) => `*✅ Paquete actualizado*\n\n› Paquete: ${name}\n› Autor: ${author}\n\n_Se aplicará a los stickers nuevos._`;

function setPack(reply, body) {
  const rest = body.trim().slice('#paquete'.length).trim();
  if (rest.toLowerCase() === 'reset') {
    setSetting('packName', null);
    setSetting('packAuthor', null);
    return reply('*✅ Paquete restablecido*\n\nLos stickers nuevos volverán a utilizar el nombre del paquete y el autor predeterminados.');
  }
  const withCreator = rest.match(/^[“"]([^“”"]+)[”"]\s+\+n\s*$/i);
  if (withCreator) {
    const name = withCreator[1].trim();
    if (!name) return reply(NAME_EMPTY, { failed: true });
    if (name.length > MAX_PACK_TEXT) return reply(NAME_TOO_LONG, { failed: true });
    setSetting('packName', name);
    setSetting('packAuthor', null);
    return reply(packSaved(name, 'nombre de quien crea el sticker.'));
  }
  const onlyName = rest.match(/^[“"]([^“”"]+)[”"]\s*$/);
  if (onlyName) {
    const name = onlyName[1].trim();
    if (!name) return reply(NAME_EMPTY, { failed: true });
    if (name.length > MAX_PACK_TEXT) return reply(NAME_TOO_LONG, { failed: true });
    setSetting('packName', name);
    setSetting('packAuthor', '');
    return reply(packSaved(name, 'sin autor.'));
  }
  const match = rest.match(/^[“"]([^“”"]+)[”"]\s+[“"]([^“”"]+)[”"]\s*$/);
  if (!match) return reply(PACK_USAGE, { failed: true });
  const [name, author] = [match[1].trim(), match[2].trim()];
  if (!name || !author) return reply('*⚠️ Campos vacíos*\n\nEl nombre y el autor no pueden quedar vacíos.', { failed: true });
  if (name.length > MAX_PACK_TEXT || author.length > MAX_PACK_TEXT) {
    return reply(`*⚠️ Nombre o autor demasiado largo*\n\nEl nombre y el autor admiten hasta ${MAX_PACK_TEXT} letras cada uno.`, { failed: true });
  }
  setSetting('packName', name);
  setSetting('packAuthor', author);
  return reply(packSaved(name, author));
}

function durationStatus() {
  const own = stickerSeconds(true);
  const forAll = getSetting('longForAll') === true;
  return [
    '',
    '╭─「 *DURACIÓN DE STICKERS* 」',
    '╰─ _Configuración de video_',
    '',
    '*Duración actual*',
    `› Dueño: hasta ${own} s.`,
    forAll
      ? `› Usuarios: hasta ${own} s, igual que el dueño.`
      : `› Usuarios: hasta ${stickerSeconds(false)} s.`,
    '',
    '*Comandos disponibles*',
    forAll
      ? `› \`#duracion <segundos>\` — Cambiar la duración del dueño y de los usuarios (${STICKER_SECONDS.min} a ${STICKER_SECONDS.max} s).`
      : `› \`#duracion <segundos>\` — Cambiar la duración del dueño (${STICKER_SECONDS.min} a ${STICKER_SECONDS.max} s). Para usuarios se aplica el menor entre la duración del dueño y ${STICKER_SECONDS.member} s.`,
    forAll
      ? `› \`#duracion todos off\` — Regresar a los usuarios a un máximo de ${STICKER_SECONDS.member} s.`
      : '› `#duracion todos on` — Dar a los usuarios la misma duración que el dueño.',
    '',
    '_Los stickers más largos se generan con menor calidad para no superar 1 MB._',
  ].join('\n');
}

function setDuration(reply, arg, arg2) {
  if (!arg) return reply(durationStatus());
  if (arg === 'todos') {
    if (arg2 !== 'on' && arg2 !== 'off') return reply(durationStatus());
    const on = arg2 === 'on';
    if ((getSetting('longForAll') === true) === on) {
      return reply(on
        ? `*ⓘ Sin cambios*\n\nLos usuarios ya podían crear stickers de hasta ${stickerSeconds(false)} s, igual que el dueño.`
        : `*ⓘ Sin cambios*\n\nLos usuarios ya tenían un límite de ${stickerSeconds(false)} s.`);
    }
    setSetting('longForAll', on);
    return reply(on
      ? `*✅ Duración extendida para usuarios*\n\nLos usuarios también podrán crear stickers de video de hasta *${stickerSeconds(false)} s*.\n\n_Desde ahora, \`#duracion <segundos>\` cambia la duración del dueño y de los usuarios._\n\n_Para volver al máximo de ${STICKER_SECONDS.member} s:_ \`#duracion todos off\``
      : `*✅ Duración restablecida*\n\nLos stickers de video de los usuarios vuelven a tener una duración máxima de *${stickerSeconds(false)} s*.\n\n_Para compartir la duración del dueño:_ \`#duracion todos on\``);
  }
  const n = /^\d+s?$/.test(arg) ? parseInt(arg, 10) : NaN;
  if (!(n >= STICKER_SECONDS.min && n <= STICKER_SECONDS.max)) {
    return reply(`*⚠️ Duración inválida*\n\nIntroduce un número entre ${STICKER_SECONDS.min} y ${STICKER_SECONDS.max} segundos.\n\n_Ejemplo:_ \`#duracion 20\``, { failed: true });
  }
  setSetting('stickerSeconds', n);
  const forAll = getSetting('longForAll') === true;
  return reply([
    '*✅ Duración actualizada*',
    '',
    `› Dueño: hasta ${n} s.`,
    forAll ? `› Usuarios: hasta ${n} s, igual que el dueño.` : `› Usuarios: hasta ${stickerSeconds(false)} s.`,
    ...(forAll ? [] : ['', `_Para dar a los usuarios los mismos ${n} s:_ \`#duracion todos on\``]),
  ].join('\n'));
}

const handler = async (message, sock, reply, isGroup, body) => {
  if (body.trim().split(/\s+/, 1)[0].toLowerCase() === '#paquete') return setPack(reply, body);
  const [cmd, arg, arg2] = body.trim().toLowerCase().split(/\s+/);
  if (cmd === '#menu-owner') return reply(adminMenu(message.key?.fromMe));
  if (cmd === '#duracion' || cmd === '#duración') return setDuration(reply, arg, arg2);
  if (cmd === '#grupos') {
    if (arg === 'todos' && !arg2) allowAllGroups();
    else if (['on','off'].includes(arg) && !arg2) setSetting('groups', arg === 'on');
    return reply([groupStatus(), 'Usa `#grupos on` o `#grupos off`. Consulta `#listagrupos` para elegir los grupos.',
      'El chatbot siempre está desactivado en grupos.'].join('\n'));
  }
  if (['#limite','#limites','#límite','#límites'].includes(cmd)) {
    if (['on','off'].includes(arg) && !arg2) setSetting('rateLimit', arg === 'on');
    return reply(limitsStatus());
  }
  if (cmd === '#listagrupos') return listGroups(sock, reply);
  if (cmd === '#permitir' || cmd === '#quitar') return changeGroup(sock, reply, cmd, arg);
  const opt = OPTIONS[cmd];
  if (arg === 'on' || arg === 'off') {
    if ((getSetting(opt.key) !== false) === (arg === 'on')) return reply(opt.already[arg]);
    setSetting(opt.key, arg === 'on');
    return reply(opt[arg]);
  }
  return reply(optionStatus(cmd, opt, getSetting(opt.key) !== false));
};

module.exports = {
  command: '#grupos',
  aliases: ['#privado', '#limite', '#limites', '#límite', '#límites', '#s-links', '#listagrupos', '#permitir', '#quitar', '#paquete', '#duracion', '#duración', '#menu-owner'],
  ownerOnly: true,
  async handler(...args) {
    try { return await handler(...args); }
    catch {
      logger.error('[Stickers] No se pudo completar el comando del dueño.');
      return args[2]('No pude confirmar la operación. Revisa la conexión y los permisos de almacenamiento del bot.');
    }
  },
};
