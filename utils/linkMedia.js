'use strict';

const { isTikTok, canonicalVideo, downloadTikTok } = require('./tiktok');
const { imageSticker, isImageUrl } = require('./imageLink');
const { execFile } = require('child_process');
const { existsSync } = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { filepathTemp } = require('./common');
const { resolveFfmpegPath } = require('./ffmpegBin');
const { execFfmpeg } = require('./ffmpegQueue');

const URL_RE = /https?:\/\/[^\s<>"“”]+/i;
const DOWNLOAD_TIMEOUT_MS = 90 * 1000;
const CROPDETECT_TIMEOUT_MS = 30 * 1000;
const BORDER_MIN_PX = 8;
const TOP_BIAS = 0.2;
const INSTAGRAM_HOSTS = ['instagram.com', 'instagr.am'];
const SITES_TEXT = 'TikTok, Instagram o un enlace HTTPS directo a una imagen JPG, PNG o WebP';
const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const IG_SHORTCODE_RE = /\/(?:p|reels?|tv)\/([A-Za-z0-9_-]{5,})/;
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']);
const MISSING_MSG = '*⚙️ Descargas de enlaces no disponibles*\n\nUsa un video público de TikTok, una publicación de Instagram o un enlace HTTPS directo a una imagen JPG, PNG o WebP.';
const IG_MISSING_MSG = '*⚙️ Descargas de Instagram no disponibles*\n\nFalta instalar instaloader en el bot.';
const DOWNLOAD_TIMEOUT_MSG = '*❌ Tiempo de descarga agotado*\n\nEl enlace tardó demasiado en descargarse. Prueba con otro.';
const VIDEO_TOO_BIG_MSG = '*⚠️ Límite de tamaño del video excedido*\n\nEl video supera el límite de *50 MB*.';
let instaloaderMissing = false;
const RECHECK_MS = 30 * 1000;
let lastCheck = 0;
execFile(instaloaderPath(), ['--version'], { timeout: 30 * 1000 }, (err) => {
  if (err?.code === 'ENOENT') instaloaderMissing = true;
});

function run(runner, bin, args, timeout) {
  return new Promise((resolve, reject) => {
    runner(bin, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = String(stderr || '');
        err.stdout = String(stdout || '');
        return reject(err);
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function hostMatches(url, hosts) {
  let host;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.port) return false;
    host = parsed.hostname.toLowerCase();
  } catch { return false; }
  return hosts.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function isInstagramLink(url) { return hostMatches(url, INSTAGRAM_HOSTS); }
function isAllowedLink(url) { return isTikTok(url) ? !!canonicalVideo(url) : isInstagramLink(url) || isImageUrl(url); }
function findLink(text) {
  const match = String(text || '').match(URL_RE);
  return match ? match[0] : null;
}
function parseLinkBody(text) {
  const noLink = String(text || '').replace(URL_RE, ' ');
  const full = /(^|\s)completo(\s|$)/i.test(noLink);
  const body = noLink.replace(/(^|\s)completo(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').trim();
  return { body, full };
}

function instaloaderPath() {
  if (process.env.INSTALOADER_PATH) return process.env.INSTALOADER_PATH;
  const local = path.join(__dirname, '..', 'bin', 'instaloader');
  return existsSync(local) ? local : 'instaloader';
}

async function missingToolMsg(url) {
  if (isTikTok(url)) return null;
  if (!isInstagramLink(url)) return isImageUrl(url) ? null : MISSING_MSG;
  if (instaloaderMissing && Date.now() - lastCheck >= RECHECK_MS) {
    lastCheck = Date.now();
    await new Promise((resolve) => execFile(instaloaderPath(), ['--version'], { timeout: 30 * 1000 }, (err) => {
      if (!err) instaloaderMissing = false;
      resolve();
    }));
  }
  return instaloaderMissing ? IG_MISSING_MSG : null;
}

async function downloadLink(url, full = false) {
  if (!/^https?:\/\//i.test(url)) throw Object.assign(new Error('link inválido'), { userMsg: '*⚠️ Enlace inválido*\n\nComprueba que el enlace esté escrito correctamente.' });
  if (isTikTok(url)) return downloadTikTok(url);
  if (!isAllowedLink(url)) throw Object.assign(new Error(`sitio no permitido: ${url}`), { userMsg: `*⚠️ Sitio no permitido*\n\nUtiliza una publicación de ${SITES_TEXT}.` });
  if (isInstagramLink(url)) return downloadInstagram(url);
  return { webp: await imageSticker(url, full), isVideo: false };
}

/** Código del post (/p/, /reel/, /tv/). Los links /share/ se siguen hasta el post. */
async function instagramShortcode(url) {
  const { pathname } = new URL(url);
  let m = pathname.match(IG_SHORTCODE_RE);
  if (!m && pathname.startsWith('/share/')) {
    try {
      const signal = AbortSignal.timeout(15000);
      let current = new URL(url);
      current.protocol = 'https:';
      for (let hop = 0; hop < 4; hop++) {
        const res = await fetch(current, { method: 'HEAD', redirect: 'manual', signal });
        const location = res.headers.get('location');
        if (!location || res.status < 300 || res.status >= 400) break;
        current = new URL(location, current);
        if (current.protocol !== 'https:' || !isInstagramLink(current)) break;
        m = current.pathname.match(IG_SHORTCODE_RE);
        if (m) break;
      }
    } catch {}
  }
  return m ? m[1] : null;
}

function instaloaderError(err) {
  const msg = String(err.stderr || '').toLowerCase();
  const e = new Error(`instaloader: ${(err.stderr || err.message || '').trim().slice(-300)}`);
  if (err.code === 'ENOENT') {
    instaloaderMissing = true;
    e.userMsg = IG_MISSING_MSG;
  }
  else if (err.killed) e.userMsg = DOWNLOAD_TIMEOUT_MSG;
  else if (msg.includes('429') || msg.includes('please wait')) e.userMsg = '*🕐 Descargas limitadas por Instagram*\n\nInstagram está limitando temporalmente las descargas. Inténtalo de nuevo en unos minutos.';
  else if (msg.includes('login') || msg.includes('private') || msg.includes('401') || msg.includes('403')) e.userMsg = '*🔒 Publicación restringida*\n\nLa publicación es privada o requiere iniciar sesión. Utiliza una publicación pública.';
  else e.userMsg = '*❌ Error de descarga de Instagram*\n\nComprueba que la publicación sea pública e inténtalo de nuevo.';
  return e;
}

/** Baja un post o reel público de Instagram con instaloader (de un carrusel, solo el primero). */
async function downloadInstagram(url) {
  if (/\/stories\//i.test(new URL(url).pathname)) {
    throw Object.assign(new Error('historia de instagram'), { userMsg: '*🔒 Historia restringida*\n\nLas historias de Instagram requieren iniciar sesión. Utiliza una publicación o un reel.' });
  }
  const shortcode = await instagramShortcode(url);
  if (!shortcode) {
    throw Object.assign(new Error(`link de instagram sin post: ${url}`), { userMsg: '*⚠️ El enlace no es una publicación*\n\nEl enlace de Instagram no corresponde a una publicación o reel.' });
  }
  const dir = filepathTemp('stk_ig', '');
  try {
    try {
      await run(execFile, instaloaderPath(), [
        '--quiet', '--no-metadata-json', '--no-captions', '--no-video-thumbnails', '--no-compress-json',
        '--slide', '1', '--max-connection-attempts', '2', '--request-timeout', '30',
        '--dirname-pattern', dir, '--filename-pattern', 'post',
        '--', `-${shortcode}`,
      ], DOWNLOAD_TIMEOUT_MS);
    } catch (err) {
      throw instaloaderError(err);
    }
    const names = await fsp.readdir(dir).catch(() => []);
    const name = names.find((n) => n.toLowerCase().endsWith('.mp4'))
      || names.find((n) => IMAGE_EXTS.has(path.extname(n).slice(1).toLowerCase()));
    if (!name) throw Object.assign(new Error('instaloader no dejó archivo'), { userMsg: '*❌ Error de Instagram*\n\nNo se pudo descargar el contenido del enlace.' });
    const ext = path.extname(name).slice(1).toLowerCase();
    const file = `${dir}.${ext}`;
    await fsp.rename(path.join(dir, name), file);
    if ((await fsp.stat(file)).size > MAX_DOWNLOAD_BYTES) {
      await fsp.unlink(file).catch(() => {});
      throw Object.assign(new Error('instagram: archivo muy grande'), { userMsg: VIDEO_TOO_BIG_MSG });
    }
    return { file, isVideo: !IMAGE_EXTS.has(ext) };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}


/**
 * Detecta bordes negros/barras con cropdetect sobre los primeros segundos.
 * @returns {Promise<string|null>} filtro "crop=w:h:x:y" o null si no hay bordes
 */
async function detectBorders(file) {
  try {
    const { stderr } = await run(execFfmpeg, resolveFfmpegPath(), [
      '-hide_banner', '-t', '4', '-i', file, '-vf', 'cropdetect=limit=24:round=2:reset=0', '-an', '-f', 'null', '-',
    ], CROPDETECT_TIMEOUT_MS);
    const all = [...stderr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)];
    if (!all.length) return null;
    const [, w, h, x, y] = all[all.length - 1].map(Number);
    if (w < 32 || h < 32) return null;
    const src = stderr.match(/Video:.*?(\d{2,5})x(\d{2,5})/);
    if (src && Number(src[1]) - w <= BORDER_MIN_PX && Number(src[2]) - h <= BORDER_MIN_PX) return null;
    return `crop=${w}:${h}:${x}:${y}`;
  } catch { return null; }
}

async function buildLinkFilter(file, full) {
  const parts = [];
  const borders = await detectBorders(file);
  if (borders) parts.push(borders);
  if (!full) parts.push(`crop='min(iw,ih)':'min(iw,ih)':'(iw-ow)/2':'(ih-oh)*${TOP_BIAS}'`);
  return parts.join(',') || null;
}

module.exports = {
  findLink, isAllowedLink, parseLinkBody, downloadLink, buildLinkFilter,
  missingToolMsg, MISSING_MSG, IG_MISSING_MSG, SITES_TEXT,
};
