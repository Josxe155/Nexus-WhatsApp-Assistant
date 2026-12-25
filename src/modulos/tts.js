// =====================================================
// MÓDULO TTS: TEXTO A VOZ
// =====================================================
// Convierte la respuesta de Nexus en audio.
//
// Importante:
// - El texto enviado por WhatsApp puede llevar emojis.
// - El audio NO debe leer emojis ni símbolos raros.
// - Por eso se limpia el texto SOLO para el TTS.
// - WhatsApp puede mostrar archivos dañados si se manda MP3 como nota de voz.
// - Para nota de voz real, WhatsApp necesita OGG/OPUS.
// - Este módulo descarga MP3 desde Google TTS y lo convierte a OGG/OPUS con ffmpeg.
// - Si ffmpeg falla, manda MP3 como audio normal, NO como nota de voz.
// - Si todo falla, Nexus manda solo texto y no se cae.
// =====================================================

import axios from 'axios';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ffmpegPath = require('../../utils/ffmpegBin').resolveFfmpegPath();
import { spawn } from 'node:child_process';
import { CONFIG } from '../configuracion.js';
import { log } from './consola.js';

// =====================================================
// LIMPIEZA PARA AUDIO
// =====================================================
// Esta función limpia SOLO lo que se usará para generar el audio.
// No cambia el texto que se envía por WhatsApp.
// Ejemplo:
// Texto WhatsApp: "Claro 😊 ¿en qué puedo ayudarte? 🤔"
// Audio TTS:      "Claro, ¿en qué puedo ayudarte?"
// =====================================================
export function limpiarParaAudio(texto = '') {
  return String(texto)
    // Quita razonamiento interno si algún modelo lo devuelve.
    .replace(/<think>[\s\S]*?<\/think>/gi, '')

    // Quita cualquier etiqueta HTML/XML simple.
    .replace(/<\/?[^>]+>/g, '')

    // Quita URLs para que no lea enlaces largos.
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/www\.\S+/gi, '')

    // Quita emojis, pictogramas, números con keycap y símbolos especiales.
    .replace(/[#*0-9]\uFE0F?\u20E3/gu, '')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}]/gu, '')
    // Cubre la mayoría de emojis modernos.
    .replace(/[\u{1F000}-\u{1FAFF}]/gu, '')

    // Cubre símbolos como ☺, ♥, ✔, ✨, ☀, etc.
    .replace(/[\u{2600}-\u{27BF}]/gu, '')

    // Quita variación de emoji y unidores.
    .replace(/[\u{FE0E}\u{FE0F}\u{200D}]/gu, '')

    // Quita banderas regionales.
    .replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '')

    // Quita tonos de piel.
    .replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '')

    // Quita markdown básico.
    .replace(/[*_~`>#]/g, '')

    // Convierte saltos de línea en pausas suaves.
    .replace(/\n+/g, '. ')

    // Evita que lea demasiados signos repetidos.
    .replace(/[!¡]{2,}/g, '!')
    .replace(/[?¿]{2,}/g, '?')
    .replace(/\.{3,}/g, '...')

    // Limpia espacios antes de signos.
    .replace(/\s+([,.!?;:])/g, '$1')

    // Limpia espacios extra.
    .replace(/\s+/g, ' ')
    .trim();
}

function contarPalabras(texto = '') {
  return String(texto || '')
    .split(/\s+/g)
    .map((palabra) => palabra.trim())
    .filter(Boolean)
    .length;
}

export function respuestaEsLargaParaAudio(texto = '') {
  const limpio = limpiarParaAudio(texto);
  if (!limpio) return false;

  const minCaracteres = Number(CONFIG.tts.minCaracteresParaAudio ?? 700);
  const minPalabras = Number(CONFIG.tts.minPalabrasParaAudio ?? 90);

  const cumpleCaracteres = minCaracteres > 0 && limpio.length >= minCaracteres;
  const cumplePalabras = minPalabras > 0 && contarPalabras(limpio) >= minPalabras;

  return cumpleCaracteres || cumplePalabras;
}

export function debeEnviarAudio({ respuesta = '' } = {}) {
  if (!CONFIG.tts.activado) return false;

  // Regla estricta: Nexus solo manda TTS en respuestas largas.
  // Aunque el usuario pida audio/voz, las respuestas cortas se quedan solo en texto.
  return respuestaEsLargaParaAudio(respuesta);
}

function limitarPorDuracion(texto = '') {
  const maxDuracion = Number(CONFIG.tts.maxDuracionSegundos || 60);
  const cps = Number(CONFIG.tts.caracteresPorSegundoEstimados || 13);
  const limitePorTiempo = Math.max(120, Math.floor(maxDuracion * cps));
  const limiteConfig = Number(CONFIG.tts.maxCaracteresAudio || limitePorTiempo);
  return String(texto || '').slice(0, Math.min(limitePorTiempo, limiteConfig));
}

function dividirTextoTTS(texto = '', max = 185) {
  const limpio = limpiarParaAudio(texto);
  const partes = [];
  let restante = limpio;

  while (restante.length > max) {
    let corte = Math.max(
      restante.lastIndexOf('.', max),
      restante.lastIndexOf(',', max),
      restante.lastIndexOf(';', max),
      restante.lastIndexOf(' ', max)
    );
    if (corte < 80) corte = max;
    partes.push(restante.slice(0, corte).trim());
    restante = restante.slice(corte).trim();
  }

  if (restante) partes.push(restante);
  return partes.filter(Boolean);
}

// Construcción de la misma URL fija de Google TTS con APIs nativas de Node.js.
export function construirUrlTTS(texto,idioma=CONFIG.tts.idioma||'es',lento=Boolean(CONFIG.tts.lento)){
  if(typeof texto!=='string'||!texto.trim()||texto.length>200)throw new RangeError('Fragmento TTS inválido');
  const url=new URL('https://translate.google.com/translate_tts');
  url.search=new URLSearchParams({ie:'UTF-8',q:texto,tl:String(idioma),total:'1',idx:'0',textlen:String(texto.length),client:'tw-ob',prev:'input',ttsspeed:lento?'0.24':'1'});
  return url.toString();
}
async function descargarFragmentoMp3(texto) {
  const url = construirUrlTTS(texto);

  const { data } = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 9000,
    maxContentLength: 1024 * 1024,
    headers: {
      'User-Agent': 'Mozilla/5.0 NexusAI'
    }
  });

  const buffer = Buffer.from(data);
  const pareceMp3 = buffer.slice(0, 3).toString() === 'ID3' || buffer[0] === 0xff;
  if (!pareceMp3 || buffer.length < 800) {
    throw new Error('Google TTS devolvió audio inválido o vacío');
  }

  return buffer;
}

async function descargarMp3TTS(texto, { completa = false } = {}) {
  const limpio = completa ? limpiarParaAudio(texto) : limitarPorDuracion(limpiarParaAudio(texto));

  if (!limpio) {
    throw new Error('Texto vacío para TTS después de limpiar emojis y símbolos');
  }

  const fragmentos = dividirTextoTTS(limpio, 185);
  const maxFragmentos = Math.max(1, Number(CONFIG.tts.maxFragmentos || 6));
  const buffers = [];

  for (const fragmento of (completa ? fragmentos : fragmentos.slice(0, maxFragmentos))) {
    buffers.push(await descargarFragmentoMp3(fragmento));
  }

  return Buffer.concat(buffers);
}


function convertirMp3AOpus(mp3Buffer) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) {
      reject(new Error('ffmpeg no está disponible'));
      return;
    }

    const ffmpeg = spawn(ffmpegPath, [
      '-hide_banner',
      '-loglevel', 'error',

      // Entrada MP3 desde memoria.
      '-i', 'pipe:0',

      // Sin video.
      '-vn',

      // Codec correcto para nota de voz de WhatsApp.
      '-acodec', 'libopus',

      // Bitrate ligero.
      '-b:a', '32k',

      // WhatsApp suele aceptar mejor 48000 Hz en OPUS.
      '-ar', '48000',

      // Mono.
      '-ac', '1',

      // Contenedor OGG.
      '-f', 'ogg',

      // Salida a memoria.
      'pipe:1'
    ]);

    const timer = setTimeout(() => { ffmpeg.kill('SIGKILL'); reject(new Error('Tiempo de conversión agotado')); }, 20000);
    const partes = [];
    const errores = [];

    ffmpeg.stdout.on('data', (chunk) => partes.push(chunk));
    ffmpeg.stderr.on('data', (chunk) => errores.push(chunk));
    ffmpeg.on('error', (err) => { clearTimeout(timer); reject(err); });
    ffmpeg.stdin.on('error', () => {});

    ffmpeg.on('close', (codigo) => {
      clearTimeout(timer);
      const salida = Buffer.concat(partes);

      if (codigo !== 0 || salida.length < 800) {
        reject(new Error(Buffer.concat(errores).toString() || `ffmpeg terminó con código ${codigo}`));
        return;
      }

      resolve(salida);
    });

    ffmpeg.stdin.end(mp3Buffer);
  });
}

export async function crearAudioTTS(texto, opciones = {}) {
  // Se limpia antes para que nunca lea emojis.
  const textoParaAudio = limpiarParaAudio(texto);

  if (!textoParaAudio) {
    throw new Error('No hay texto válido para generar audio TTS');
  }

  const mp3 = await descargarMp3TTS(textoParaAudio, opciones);

  if (CONFIG.tts.enviarComoNotaDeVoz) {
    try {
      const opus = await convertirMp3AOpus(mp3);

      return {
        buffer: opus,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
        formato: 'ogg-opus'
      };
    } catch (error) {
      // Si la conversión falla, mejor mandar MP3 normal que una nota de voz dañada.
      log.warn('No pude convertir TTS a nota de voz OGG/OPUS. Enviaré MP3 normal.');
    }
  }

  return {
    buffer: mp3,
    mimetype: 'audio/mpeg',
    ptt: false,
    formato: 'mp3'
  };
}

export async function enviarRespuestaConAudio(sock, jid, respuesta, textoUsuario = '', opciones = {}) {
  const enviarTexto = CONFIG.tts.enviarTextoTambien !== false;
  const enviarAudio = debeEnviarAudio({ textoUsuario, respuesta });
  const extra = opciones.quoted ? { quoted: opciones.quoted } : undefined;
  let mensajeTexto = null;

  // El texto normal sí conserva emojis.
  if (enviarTexto || !enviarAudio) {
    mensajeTexto = await sock.sendMessage(jid, { text: respuesta }, extra);
  }

  if (!enviarAudio) return mensajeTexto;

  try {
    const audio = await crearAudioTTS(respuesta);

    await sock.sendMessage(jid, {
      audio: audio.buffer,
      mimetype: audio.mimetype,
      ptt: audio.ptt
    }, extra);

    log.ok(`Audio TTS enviado a ${jid} (${audio.formato})`);
  } catch (error) {
    log.warn(`No se pudo enviar audio TTS. Se dejó solo texto: ${error.message}`);
  }

  return mensajeTexto;
}