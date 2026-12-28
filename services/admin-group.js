'use strict';

const { sendVerifiedMessage } = require('../utils/sendLimiter');

const GROUP = /^\d+(?:-\d+)?@g\.us$/;
const bare = value => String(value || '').replace(/:\d+@/, '@');
const ADMIN_PATH = 'nexus/admin';
const unavailable = () => new Error('Grupo administrativo no verificado.');

function createAdminGroup({ getDb, logger = console, pinnedGroup = process.env.ADMIN_GROUP_JID }) {
  const override = String(pinnedGroup || '').trim();
  let pinned = null;
  let active = null;

  function attach(sock) {
    if (sock === active?.sock || typeof sock?.groupMetadata !== 'function') return;
    const connection = { sock, fetch: sock.groupMetadata.bind(sock), revision: 0 };
    active = connection;
    const invalidate = jid => {
      if (!pinned || jid === pinned) connection.revision++;
    };
    sock.ev?.on('group-participants.update', event => invalidate(event?.id));
    sock.ev?.on('groups.update', events => events?.forEach(event => invalidate(event?.id)));
    sock.ev?.on('connection.update', ({ connection: state }) => {
      if (state === 'close' && active === connection) active = null;
    });
  }

  function isSelf(sock, jid) {
    const own = [sock?.user?.id, sock?.user?.lid, sock?.user?.phoneNumber].filter(Boolean).map(bare);
    return !!jid && own.includes(bare(jid));
  }

  async function alone(sock, jid) {
    const connection = active;
    if (!GROUP.test(jid) || connection?.sock !== sock) return false;
    const revision = connection.revision;
    try {
      const metadata = await connection.fetch(jid);
      const participants = metadata?.participants;
      const member = Array.isArray(participants) && participants[0];
      return active === connection && revision === connection.revision &&
        metadata?.id === jid && Array.isArray(participants) && participants.length === 1 &&
        [member?.id, member?.lid, member?.phoneNumber].some(id => isSelf(sock, id));
    } catch {
      return false;
    }
  }

  async function configured() {
    const ref = (await getDb()).ref(ADMIN_PATH);
    const [binding, pin] = await Promise.all([
      ref.child('privateGroup').get(),
      ref.child('privateGroupPin').get(),
    ]);
    const jid = binding.val();
    const savedPin = pin.val();
    if (jid == null && savedPin == null && !pinned && !override) return null;
    if (typeof jid !== 'string' || !GROUP.test(jid) || (savedPin != null && savedPin !== jid) ||
        (pinned && savedPin !== pinned) || (override && override !== jid)) throw unavailable();
    if (savedPin === jid) pinned = jid;
    return jid;
  }

  // Una transacción conserva el ID previo y fija el vínculo sin cambiar otros datos administrativos.
  async function pinGroup(jid, { existing = false } = {}) {
    const ref = (await getDb()).ref(ADMIN_PATH);
    const result = await ref.transaction(current => {
      if (current != null && (typeof current !== 'object' || Array.isArray(current))) return current;
      const data = current || {};
      if ((existing && data.privateGroup !== jid) ||
          (data.privateGroup != null && data.privateGroup !== jid) ||
          (data.privateGroupPin != null && data.privateGroupPin !== jid) ||
          (pinned && pinned !== jid) || (override && override !== jid)) return current;
      return { ...data, privateGroup: jid, privateGroupPin: jid };
    }, undefined, false);
    const saved = result?.snapshot?.val();
    if (!result?.committed || saved?.privateGroup !== jid || saved?.privateGroupPin !== jid) return false;
    pinned = jid;
    return true;
  }

  async function destination(sock) {
    try {
      const connection = active;
      const revision = connection?.revision;
      const jid = await configured();
      if (!jid || !await alone(sock, jid)) return null;
      if (!pinned && !await pinGroup(jid, { existing: true })) return null;
      return active === connection && connection.revision === revision ? jid : null;
    } catch {
      return null;
    }
  }

  async function authorized(sock, jid) {
    return !!jid && await destination(sock) === jid;
  }

  async function register(sock, message) {
    const jid = message?.key?.remoteJid;
    if (!message?.key?.fromMe || !GROUP.test(jid) || (override && override !== jid) || !await alone(sock, jid)) return false;
    try {
      if (!await pinGroup(jid)) return false;
      logger.info?.('[NWA] Grupo privado de administración vinculado.');
      return true;
    } catch {
      return false;
    }
  }

  async function send(sock, content, expected = null, options) {
    const jid = expected ?? await configured();
    if (typeof jid !== 'string' || !GROUP.test(jid)) throw unavailable();
    const sent = await sendVerifiedMessage(sock, jid, content, options, async currentSock => {
      const connection = active;
      const revision = connection?.revision;
      if (currentSock !== sock || connection?.sock !== sock || !await authorized(currentSock, jid) ||
          active !== connection || connection.revision !== revision) throw unavailable();
    });
    if (!sent?.key?.id) throw new Error('Envío sin confirmación.');
    return sent;
  }

  return { attach, isSelf, alone, configured, destination, authorized, register, send };
}

module.exports = { createAdminGroup, GROUP };
