'use strict';

const fs = require('fs');
const path = require('path');
const logger = require('./logger');

// Estas claves cambian con casi cada mensaje, así que se guardan en lote en vez de esperar al disco en cada uno.
// Las demás (pre-key, app-state...) se escriben al momento, porque perderlas rompería la sesión.
const DEFERRED_TYPES = new Set(['session', 'sender-key', 'sender-key-memory', 'device-list', 'tctoken']);
// Baileys guarda un secreto por mensaje para descifrar votos y reacciones cifradas, y nunca los borra.
// El bot no usa nada de eso, así que no se guardan.
const SKIPPED_TYPES = new Set(['message-secret']);
const FLUSH_MS = 1000;
const EXIT_TIMEOUT_MS = 5000;

let store = null;
let pending = new Map();
let inflight = new Map();
let timer = null;
let flushing = Promise.resolve();
let generation = 0;

const keyOf = (type, id) => `${type}\u0000${id}`;

function group(entries) {
  const data = {};
  for (const [key, value] of entries) {
    const [type, id] = key.split('\u0000');
    (data[type] ||= {})[id] = value;
  }
  return data;
}

function flush() {
  clearTimeout(timer);
  timer = null;
  if (!pending.size) return flushing;
  const batch = pending;
  const gen = generation;
  pending = new Map();
  flushing = flushing.then(async () => {
    if (gen !== generation) return;
    inflight = batch;
    try {
      await store.set(group(batch));
    } catch (error) {
      if (gen !== generation) return;
      logger.warn(`No se pudieron guardar ${batch.size} claves, se reintenta: ${error?.message || error}`);
      for (const [key, value] of batch) if (!pending.has(key)) pending.set(key, value);
      schedule();
    } finally {
      inflight = new Map();
    }
  });
  return flushing;
}

function schedule() {
  if (!timer) timer = setTimeout(flush, FLUSH_MS);
}

const keyStore = {
  async get(type, ids) {
    if (SKIPPED_TYPES.has(type)) return {};
    const data = {};
    const missing = [];
    for (const id of ids) {
      const key = keyOf(type, id);
      if (pending.has(key)) data[id] = pending.get(key);
      else if (inflight.has(key)) data[id] = inflight.get(key);
      else missing.push(id);
    }
    if (missing.length) Object.assign(data, await store.get(type, missing));
    for (const id of ids) if (data[id] === null) delete data[id];
    return data;
  },
  async set(data) {
    const now = {};
    for (const type in data) {
      if (SKIPPED_TYPES.has(type)) continue;
      if (!DEFERRED_TYPES.has(type)) {
        now[type] = data[type];
        continue;
      }
      for (const id in data[type]) pending.set(keyOf(type, id), data[type][id] ?? null);
    }
    if (pending.size) schedule();
    if (Object.keys(now).length) await store.set(now);
  },
};

// Cada conexión crea su propio almacén de archivos; las claves en espera se conservan entre reconexiones.
function useKeyWriteBehind(fileKeys) {
  store = fileKeys;
  return keyStore;
}

// Borra las claves que se guardaron antes de filtrarlas
async function removeSkippedKeyFiles(dir) {
  const names = await fs.promises.readdir(dir).catch(() => []);
  const old = names.filter((n) => [...SKIPPED_TYPES].some((t) => n.startsWith(`${t}-`)));
  for (const n of old) await fs.promises.unlink(path.join(dir, n)).catch(() => {});
  if (old.length) logger.info(`Se borraron ${old.length} claves de sesión que el bot no usa.`);
}

// Se llama antes de borrar la carpeta de sesión, cuando las claves en espera ya no sirven.
function discardPendingKeys() {
  generation++;
  clearTimeout(timer);
  timer = null;
  pending = new Map();
}

function flushPendingKeys() {
  return flush();
}

function installExitFlush() {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      const done = () => process.kill(process.pid, signal);
      setTimeout(done, EXIT_TIMEOUT_MS).unref();
      flush().then(done, done);
    });
  }
}

module.exports = { useKeyWriteBehind, discardPendingKeys, removeSkippedKeyFiles, flushPendingKeys, installExitFlush };
