'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { filepathTemp } = require('./common');

const HOSTS = new Set(['www.tiktok.com', 'tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com']);
const LIMIT = 50 * 1024 * 1024;
const INVALID = 'Usa el enlace de un video público de TikTok. No se admiten perfiles, directos ni álbumes.';
const TOO_BIG = 'El video de TikTok supera los 50 MiB. Prueba con uno más corto.';
let active = 0;

function isTikTok(url) {
  try { return HOSTS.has(new URL(url).hostname); } catch { return false; }
}

function canonicalVideo(value) {
  if (!isTikTok(value)) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const path = url.pathname.replace(/\/$/, '');
  if (['vm.tiktok.com', 'vt.tiktok.com'].includes(url.hostname)) {
    return /^\/[\w-]{5,64}$/.test(path) ? url.origin + path + '/' : null;
  }
  if (/^\/t\/[\w-]{5,64}$/.test(path)) return 'https://www.tiktok.com' + path + '/';
  if (/^\/(?:@[\w.-]+|share)\/video\/\d{10,22}$/.test(path)) return 'https://www.tiktok.com' + path;
  const mobile = path.match(/^\/v\/(\d{10,22})(?:\.html)?$/);
  return mobile ? 'https://www.tiktok.com/share/video/' + mobile[1] : null;
}

function failure(userMsg) {
  return Object.assign(new Error('TikTok no disponible'), { userMsg });
}

async function downloadTikTok(value) {
  const url = canonicalVideo(value);
  if (!url) throw failure(INVALID);
  if (active >= 2) throw failure('Ya hay dos descargas de TikTok en curso. Inténtalo en unos segundos.');
  const file = filepathTemp('stk_tiktok', '.mp4');
  let child, timer, copy, timedOut = false;
  active++;
  try {
    // Un solo MP4 progresivo conserva el audio y evita listas o archivos auxiliares.
    child = childProcess.spawn(process.env.YT_DLP_PATH || 'yt-dlp', [
      '--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--no-playlist',
      '--use-extractors', 'TikTok,vm.tiktok', '--socket-timeout', '15',
      '--retries', '1', '--extractor-retries', '1', '--quiet', '--no-progress',
      '-f', 'best[ext=mp4][protocol=https][height<=720]/best[ext=mp4][protocol=https]/bestvideo[ext=mp4][protocol=https]',
      '-o', '-', '--', url,
    ], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 90000);
    const exit = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    let size = 0;
    copy = pipeline(child.stdout, async function* (chunks) {
      for await (const chunk of chunks) {
        size += chunk.length;
        if (size > LIMIT) throw failure(TOO_BIG);
        yield chunk;
      }
    }, fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }));
    const [code] = await Promise.all([exit, copy]);
    if (code !== 0 || !size) throw failure('No pude descargar el video de TikTok. Comprueba que sea público y esté disponible sin iniciar sesión.');
    return { file, isVideo: true, source: 'tiktok' };
  } catch (error) {
    child?.kill('SIGKILL');
    if (copy) await copy.catch(() => {});
    await fs.promises.unlink(file).catch(() => {});
    if (timedOut) throw failure('TikTok tardó demasiado en responder. Prueba de nuevo más tarde.');
    if (error.code === 'ENOENT') throw failure('Falta instalar yt-dlp en el servidor del bot.');
    if (error.userMsg) throw error;
    throw failure('No pude descargar el video de TikTok. Inténtalo más tarde.');
  } finally {
    clearTimeout(timer);
    active--;
  }
}

module.exports = { isTikTok, canonicalVideo, downloadTikTok };
