// =====================================================
// GENERACIÓN DE MULTIMEDIA
// =====================================================
// Usa Pollinations como alternativa gratuita/con límites para generar imágenes
// y stickers. También deja base para GIF/video cuando el endpoint esté activo.
// =====================================================

import axios from 'axios';
import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import { CONFIG } from '../configuracion.js';
import { log } from './consola.js';

function limpiar(texto = '') {
  return String(texto || '').replace(/\s+/g, ' ').trim();
}

function quitarComando(texto = '', comandos = []) {
  let salida = limpiar(texto);
  for (const comando of comandos.filter(Boolean)) {
    const patron = new RegExp(`^${String(comando).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`, 'i');
    salida = salida.replace(patron, '').trim();
  }
  return salida;
}

function apiKeyPollinations() {
  const key = CONFIG.apiKeys?.pollinations || CONFIG.generacionMedia?.pollinationsApiKey || '';
  if (!key || String(key).includes('PEGA_AQUI')) return '';
  return String(key).trim();
}

function promptSeguro(prompt = '') {
  const base = limpiar(prompt).slice(0, CONFIG.generacionMedia?.maxCaracteresPrompt || 600);
  return base || 'sticker cute robot assistant, clean style';
}

function urlPollinationsImagen(prompt, opciones = {}) {
  const params = new URLSearchParams();
  const mediaCfg = CONFIG.generacionMedia || {};
  const key = apiKeyPollinations();

  params.set('width', String(opciones.width || mediaCfg.imagen?.width || 1024));
  params.set('height', String(opciones.height || mediaCfg.imagen?.height || 1024));
  params.set('nologo', String(mediaCfg.imagen?.sinLogo ?? true));
  params.set('model', opciones.model || mediaCfg.modelos?.imagen || 'flux');
  params.set('enhance', String(mediaCfg.imagen?.enhance ?? true));
  if (mediaCfg.imagen?.seed) params.set('seed', String(mediaCfg.imagen.seed));
  if (key) params.set('key', key);

  return `https://gen.pollinations.ai/image/${encodeURIComponent(promptSeguro(prompt))}?${params.toString()}`;
}

async function descargarBuffer(url, timeout = 90000) {
  const { data, headers } = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout,
    headers: { 'User-Agent': 'NexusWhatsAppAI/2.2' },
    maxContentLength: 20 * 1024 * 1024,
    maxBodyLength: 20 * 1024 * 1024
  });

  const buffer = Buffer.from(data);
  if (buffer.length < 800) throw new Error('La API devolvió un archivo vacío o inválido');
  return { buffer, contentType: headers?.['content-type'] || '' };
}

export async function generarImagenPollinations(prompt, opciones = {}) {
  const url = urlPollinationsImagen(prompt, opciones);
  const resultado = await descargarBuffer(url, CONFIG.generacionMedia?.timeoutMs || 90000);
  return {
    ...resultado,
    proveedor: 'pollinations',
    prompt: promptSeguro(prompt)
  };
}

function convertirImagenAWebp(buffer) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) {
      reject(new Error('ffmpeg no está disponible para convertir sticker'));
      return;
    }

    const ffmpeg = spawn(ffmpegPath, [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', 'pipe:0',
      '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=white@0.0',
      '-vcodec', 'libwebp',
      '-lossless', '0',
      '-compression_level', '6',
      '-q:v', '75',
      '-preset', 'picture',
      '-an',
      '-vsync', '0',
      '-f', 'webp',
      'pipe:1'
    ]);

    const partes = [];
    const errores = [];
    ffmpeg.stdout.on('data', (chunk) => partes.push(chunk));
    ffmpeg.stderr.on('data', (chunk) => errores.push(chunk));
    ffmpeg.on('error', reject);
    ffmpeg.on('close', (codigo) => {
      const salida = Buffer.concat(partes);
      if (codigo !== 0 || salida.length < 800) {
        reject(new Error(Buffer.concat(errores).toString() || `ffmpeg terminó con código ${codigo}`));
        return;
      }
      resolve(salida);
    });
    ffmpeg.stdin.end(buffer);
  });
}

export async function generarStickerDesdePrompt(prompt) {
  const estilo = CONFIG.generacionMedia?.sticker?.estilo || 'sticker de WhatsApp, fondo transparente si es posible, personaje expresivo, bordes limpios';
  const imagen = await generarImagenPollinations(`${promptSeguro(prompt)}, ${estilo}`, {
    width: CONFIG.generacionMedia?.sticker?.width || 768,
    height: CONFIG.generacionMedia?.sticker?.height || 768
  });
  const webp = await convertirImagenAWebp(imagen.buffer);
  return { ...imagen, buffer: webp, contentType: 'image/webp' };
}

async function intentarVideoPollinations(prompt) {
  const mediaCfg = CONFIG.generacionMedia || {};
  if (!mediaCfg.video?.experimental) return null;

  const key = apiKeyPollinations();
  const params = new URLSearchParams();
  params.set('model', mediaCfg.modelos?.video || 'seedance');
  if (key) params.set('key', key);

  const url = `https://gen.pollinations.ai/video/${encodeURIComponent(promptSeguro(prompt))}?${params.toString()}`;
  return descargarBuffer(url, mediaCfg.video?.timeoutMs || 180000);
}

export function detectarSolicitudMedia(texto = '') {
  if (!CONFIG.generacionMedia?.activada) return null;
  const original = limpiar(texto);
  const t = original.toLowerCase();
  const comandos = CONFIG.comandos || {};

  if (t === (comandos.media || '.media')) return { tipo: 'ayuda', prompt: '' };

  const reglas = [
    { tipo: 'sticker', comandos: [comandos.sticker], patrones: [/^(?:crea|crear|haz|hacer|genera|generar)\s+(?:un\s+)?sticker\s+(?:de|sobre|con|:)?\s*/i] },
    { tipo: 'imagen', comandos: [comandos.imagen], patrones: [/^(?:crea|crear|haz|hacer|genera|generar)\s+(?:una\s+)?(?:imagen|foto|dibujo)\s+(?:de|sobre|con|:)?\s*/i] },
    { tipo: 'gif', comandos: [comandos.gif], patrones: [/^(?:crea|crear|haz|hacer|genera|generar)\s+(?:un\s+)?gif\s+(?:de|sobre|con|:)?\s*/i] },
    { tipo: 'video', comandos: [comandos.video], patrones: [/^(?:crea|crear|haz|hacer|genera|generar)\s+(?:un\s+)?v[ií]deo\s+(?:de|sobre|con|:)?\s*/i] }
  ];

  for (const regla of reglas) {
    const comando = regla.comandos.find(Boolean);
    if (comando && (t === comando || t.startsWith(`${comando} `))) {
      return { tipo: regla.tipo, prompt: quitarComando(original, regla.comandos) };
    }

    for (const patron of regla.patrones) {
      if (patron.test(original)) {
        return { tipo: regla.tipo, prompt: original.replace(patron, '').trim() };
      }
    }
  }

  return null;
}

export function textoAyudaMedia() {
  return (
    '🎨 *Multimedia Nexus*\n\n' +
    'Puedes pedirme:\n' +
    '• `.imagen gato astronauta estilo cyberpunk`\n' +
    '• `.sticker robot feliz diciendo OK`\n' +
    '• `.gif personaje saludando` *(fallback a imagen si el video/GIF no está disponible)*\n' +
    '• `.video paisaje futurista con lluvia` *(experimental)*\n\n' +
    'Tip: escribe el prompt directo después del comando. Mientras más claro, mejor sale. ✨'
  );
}

export async function manejarSolicitudMedia(sock, jid, msg, texto = '') {
  const solicitud = detectarSolicitudMedia(texto);
  if (!solicitud) return false;

  if (solicitud.tipo === 'ayuda') {
    await sock.sendMessage(jid, { text: textoAyudaMedia() }, { quoted: msg });
    return true;
  }

  const prompt = promptSeguro(solicitud.prompt);
  if (!solicitud.prompt) {
    await sock.sendMessage(jid, { text: textoAyudaMedia() }, { quoted: msg });
    return true;
  }

  try {
    if (solicitud.tipo === 'sticker') {
      const sticker = await generarStickerDesdePrompt(prompt);
      await sock.sendMessage(jid, { sticker: sticker.buffer }, { quoted: msg });
      log.ok(`Sticker generado con ${sticker.proveedor}`);
      return true;
    }

    if (solicitud.tipo === 'imagen') {
      const imagen = await generarImagenPollinations(prompt);
      await sock.sendMessage(jid, {
        image: imagen.buffer,
        caption: `🖼️ Listo: ${prompt}`
      }, { quoted: msg });
      log.ok(`Imagen generada con ${imagen.proveedor}`);
      return true;
    }

    if (solicitud.tipo === 'gif' || solicitud.tipo === 'video') {
      const video = await intentarVideoPollinations(prompt).catch((error) => {
        log.warn(`Video/GIF experimental no disponible: ${error.message}`);
        return null;
      });

      if (video?.buffer) {
        await sock.sendMessage(jid, {
          video: video.buffer,
          gifPlayback: solicitud.tipo === 'gif',
          caption: `${solicitud.tipo === 'gif' ? '🎞️ GIF' : '🎬 Video'} listo: ${prompt}`
        }, { quoted: msg });
        return true;
      }

      const imagen = await generarImagenPollinations(`${prompt}, cinematic frame, dynamic action`);
      await sock.sendMessage(jid, {
        image: imagen.buffer,
        caption: `🎞️ No pude generar ${solicitud.tipo} estable ahora; te dejo una imagen base para ese concepto: ${prompt}`
      }, { quoted: msg });
      return true;
    }
  } catch (error) {
    log.warn(`No se pudo generar multimedia: ${error.message}`);
    await sock.sendMessage(jid, {
      text: `No pude generar eso ahora mismo 😕. Prueba con un prompt más simple o intenta de nuevo en unos minutos.`
    }, { quoted: msg });
    return true;
  }

  return false;
}
