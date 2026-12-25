'use strict';

const fs = require('fs');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { downloadContentFromMessage } = require('./baileys');

class TooBigError extends Error {
  constructor(bytes) {
    super('archivo demasiado grande');
    this.tooBig = true;
    this.bytes = bytes;
  }
}

/** Devuelve los bytes escritos. Si falla, borra el archivo y lanza TooBigError o "download timeout". */
async function downloadToFile(media, type, filePath, { maxBytes = Infinity, timeoutMs = 0 } = {}) {
  const controller = new AbortController();
  const timer = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : null;
  let size = 0;
  try {
    const starting = downloadContentFromMessage(media, type, { options: { signal: controller.signal } });
    const aborted = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('download timeout')), { once: true });
    });
    aborted.catch(() => {});
    const source = await Promise.race([starting, aborted]);
    const limit = new Transform({
      transform(chunk, _enc, done) {
        size += chunk.length;
        done(size > maxBytes ? new TooBigError(size) : null, chunk);
      },
    });
    await pipeline(source, limit, fs.createWriteStream(filePath), { signal: controller.signal });
    return size;
  } catch (err) {
    await fs.promises.unlink(filePath).catch(() => {});
    if (controller.signal.aborted && !err.tooBig) throw new Error('download timeout');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { downloadToFile, TooBigError };
