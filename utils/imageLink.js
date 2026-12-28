'use strict';

const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');
const ipaddr = require('ipaddr.js');

const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const INVALID = 'Usa un enlace HTTPS directo a una imagen pública JPG, PNG o WebP estática, sin redirecciones.';
const LARGE = 'La imagen supera el límite de 8 MiB o 16 megapíxeles.';
const failure = (userMsg = INVALID) => Object.assign(new Error('Imagen no disponible'), { userMsg });
let active = 0;

function isImageUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      !net.isIP(url.hostname.replace(/^\[|\]$/g, '')) && url.hostname.includes('.');
  } catch { return false; }
}

// Se valida la misma dirección que se entrega al socket, sin resolverla dos veces.
function publicLookup(host, options, callback) {
  dns.lookup(host, { all: true }, (error, addresses) => {
    if (error || !addresses.length || addresses.some(({address}) =>
      ipaddr.process(address).range() !== 'unicast')) return callback(failure());
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

function requestImage(url) {
  return new Promise((resolve, reject) => {
    https.get(url, {
      agent: false, lookup: publicLookup, signal: AbortSignal.timeout(15000),
      headers: { Accept: [...TYPES].join(', ') },
    }, resolve).once('error', reject);
  });
}

async function readImage(response) {
  try {
    const type = response.headers['content-type']?.split(';')[0].trim().toLowerCase();
    if (response.statusCode !== 200 || !TYPES.has(type)) throw failure();
    if (Number(response.headers['content-length']) > MAX_BYTES) throw failure(LARGE);
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > MAX_BYTES) throw failure(LARGE);
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    const jpeg = data[0] === 255 && data[1] === 216 && data[2] === 255;
    const png = data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a','hex'));
    const webp = data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP';
    if (!jpeg && !png && !webp) throw failure();
    return data;
  } finally {
    response.destroy();
  }
}

async function imageSticker(url, full = false) {
  if (!isImageUrl(url)) throw failure();
  if (active >= 3) throw failure('Hay varias imágenes en proceso. Inténtalo en unos segundos.');
  active++;
  try {
    const sharp = require('sharp');
    const data = await readImage(await requestImage(url));
    const image = sharp(data, { limitInputPixels: 16000000, failOn: 'error' });
    const meta = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format) || meta.pages > 1) throw failure();
    const resized = image.autoOrient().resize(512, 512, {
      fit: full ? 'contain' : 'cover', background: '#00000000',
    });
    for (const quality of [85, 65, 45, 25]) {
      const result = await resized.clone().webp({quality, alphaQuality: quality}).toBuffer();
      if (result.length <= 280 * 1024) return result;
    }
    throw failure(LARGE);
  } catch (error) {
    if (error.userMsg) throw error;
    throw failure(/pixel limit/i.test(error.message) ? LARGE : INVALID);
  } finally {
    active--;
  }
}

module.exports = { imageSticker, isImageUrl };
