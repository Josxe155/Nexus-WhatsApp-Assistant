const COMMAND_GAP_MS  = 1 * 1000;
const HEAVY_GAP_MS    = 5 * 1000;
const USER_WINDOW_MS  = 10 * 1000;
const USER_MAX        = 10;
const HEAVY_WINDOW_MS = 60 * 1000;
const HEAVY_MAX       = 6;
const GROUP_WINDOW_MS = 10 * 1000;
const GROUP_MAX       = 25;
const STICKER_WINDOW_MS = 60 * 60 * 1000;
const STICKER_MAX       = 15;
const STICKER_MINUTE_MAX = 5;
const STICKER_LIMIT_TEXT = `${STICKER_MINUTE_MAX} por minuto y ${STICKER_MAX} por hora`;
const pending = new Map();
const NOTICE_GAP_MS     = 30 * 1000;

const HEAVY_COMMANDS = new Set(['#s+a', '#tomp4', '#stickertovideo', '#s2mp4', '#cmp3', '#recortar', '#1:1', '#1x1', '#square']);

const STICKER_COMMANDS = new Set(['#s', '#sticker', '#stiker', '#s+a', '#s-audio', '#sonido', '#s-name']);

const windows = {
  user:    { ms: USER_WINDOW_MS,    max: USER_MAX,    hits: new Map() },
  heavy:   { ms: HEAVY_WINDOW_MS,   max: HEAVY_MAX,   hits: new Map() },
  group:   { ms: GROUP_WINDOW_MS,   max: GROUP_MAX,   hits: new Map() },
  stickerMinute: { ms: 60000, max: STICKER_MINUTE_MAX, hits: new Map() },
  sticker: { ms: STICKER_WINDOW_MS, max: STICKER_MAX, hits: new Map() },
};
const gaps = {
  cooldown:      { ms: COMMAND_GAP_MS, last: new Map() },
  heavyCooldown: { ms: HEAVY_GAP_MS,   last: new Map() },
};
const lastNotice = new Map();

function recent(win, id, now) {
  const list = win.hits.get(id);
  if (!list) return [];
  while (list.length && now - list[0] >= win.ms) list.shift();
  if (!list.length) win.hits.delete(id);
  return list;
}

setInterval(() => {
  const now = Date.now();
  for (const win of Object.values(windows))
    for (const id of [...win.hits.keys()]) recent(win, id, now);
  for (const gap of Object.values(gaps))
    for (const [id, at] of gap.last)
      if (now - at >= gap.ms) gap.last.delete(id);
  for (const [id, at] of lastNotice)
    if (now - at >= NOTICE_GAP_MS) lastNotice.delete(id);
}, 60 * 1000).unref();

function shouldNotifyLimit({ noticeId }) {
  const now = Date.now();
  const at = lastNotice.get(noticeId);
  if (at !== undefined && now - at < NOTICE_GAP_MS) return false;
  lastNotice.set(noticeId, now);
  return true;
}

function limited(reason, remainingMs, noticeId) {
  const remaining = Math.max(1, Math.ceil(remainingMs / 1000));
  return { limited: true, reason, remaining, noticeId };
}

function checkRateLimit(userId, { chatId, isGroup = false, heavy = false, sticker = false, reserve = false, exempt = false, full = true } = {}) {
  if (exempt) return { limited: false };
  const now = Date.now();

  // El mismo remitente comparte cupo entre todos los grupos y su chat privado.
  if (full && sticker) {
    for (const reason of ['sticker', 'stickerMinute']) {
      const win = windows[reason];
      const hits = recent(win, userId, now);
      if (hits.length + (pending.get(userId) || 0) >= win.max) {
        return limited(reason, hits.length ? hits[0] + win.ms - now : 1000, reason + ':' + userId);
      }
    }
  }
  if (full) {
    const active = heavy ? ['cooldown', 'heavyCooldown'] : ['cooldown'];
    for (const reason of active) {
      const at = gaps[reason].last.get(userId);
      if (at && now - at < gaps[reason].ms) return limited(reason, at + gaps[reason].ms - now, userId);
    }
  }

  const checks = [];
  if (full && isGroup && chatId) checks.push(['group', chatId]);
  checks.push(['user', userId]);
  if (full && heavy) checks.push(['heavy', userId]);

  for (const [reason, id] of checks) {
    const win = windows[reason];
    const list = recent(win, id, now);
    if (list.length >= win.max) {
      const noticeId = reason === 'group' ? `group:${id}` : userId;
      return limited(reason, list[0] + win.ms - now, noticeId);
    }
  }

  for (const [reason, id] of checks) {
    const win = windows[reason];
    if (!win.hits.has(id)) win.hits.set(id, []);
    win.hits.get(id).push(now);
  }
  if (full) {
    gaps.cooldown.last.set(userId, now);
    if (heavy) gaps.heavyCooldown.last.set(userId, now);
  }
  if (!full || !sticker) return { limited: false };

  // Reservar antes de descargar. Solo una entrega confirmada consume el cupo.
  pending.set(userId, (pending.get(userId) || 0) + 1);
  let done = false;
  function finish(sent) {
    if (done) return;
    done = true;
    const left = pending.get(userId) - 1;
    if (left) pending.set(userId, left);
    else pending.delete(userId);
    if (!sent) return;
    const at = Date.now();
    for (const win of [windows.sticker, windows.stickerMinute]) {
      const hits = recent(win, userId, at);
      hits.push(at);
      win.hits.set(userId, hits);
    }
  }
  if (reserve) return { limited: false, finish };
  finish(true);
  return { limited: false };
}

function rateLimitMessage({ reason, remaining }) {
  if (reason === 'stickerMinute') return `*🕐 Límite de stickers*\n\nMáximo ${STICKER_LIMIT_TEXT} entre todos tus chats. Se incluyen los que están en proceso. Inténtalo en ${remaining} s.`;
  if (reason === 'sticker') return `*🕐 Límite por hora alcanzado*\n\n› Límite: ${STICKER_MAX} stickers por hora.\n› Tiempo restante: ${Math.ceil(remaining / 60)} min.\n\nPodrás crear más stickers cuando termine la espera.`;
  if (reason === 'group') return `*🕐 Grupo ocupado*\n\nEl bot está recibiendo demasiados comandos en este grupo.\n\n_Tiempo de espera: ${remaining} s._`;
  if (reason === 'heavy') return `*🕐 Límite de conversiones*\n\n› Límite: ${HEAVY_MAX} conversiones por minuto.\n› Tiempo de espera: ${remaining} s.`;
  if (reason === 'heavyCooldown') return `*🕐 Espera un momento*\n\nPodrás realizar otra conversión en ${remaining} s.`;
  if (reason === 'cooldown') return `*🕐 Intervalo entre comandos*\n\nEspera ${remaining} s antes de enviar otro comando.`;
  return `*🕐 Demasiadas solicitudes*\n\nEspera ${remaining} s antes de continuar.`;
}

module.exports = { STICKER_LIMIT_TEXT, checkRateLimit, shouldNotifyLimit, rateLimitMessage, HEAVY_COMMANDS, STICKER_COMMANDS };
