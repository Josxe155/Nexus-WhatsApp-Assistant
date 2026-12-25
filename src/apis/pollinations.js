// API POLLINATIONS
// - Texto/documentos: endpoint OpenAI-compatible de Pollinations.
// - Imágenes/stickers/GIF/video: análisis visual del archivo actual, sin memoria vieja.
// - La clave se configura únicamente en src/configuracion.js.

import axios from 'axios';
import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import { CONFIG } from '../configuracion.js';

const apiKey = () => {
  const key = CONFIG.apiKeys?.pollinations || CONFIG.generacionMedia?.pollinationsApiKey || '';
  if (!key || String(key).includes('PEGA_AQUI_')) return '';
  return String(key).trim().replace(/^['\"]|['\"]$/g, '');
};

function limitarEntrada(texto = '', opciones = {}) {
  const max = Math.min(12000, Math.max(CONFIG.ahorroTokens?.maxCaracteresEntradaTexto || 3500, Number(opciones.maxInputChars) || 0));
  return String(texto || '').slice(0, max);
}

function endpointTexto() {
  const params = new URLSearchParams();
  const key = apiKey();
  if (key) {
    // Pollinations acepta endpoints simples; algunos despliegues usan token/key por query.
    params.set('token', key);
    params.set('key', key);
  }
  params.set('private', 'true');
  const query = params.toString();
  return `https://text.pollinations.ai/openai${query ? `?${query}` : ''}`;
}

function headersJson() {
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'NexusWhatsAppAI/2.3'
  };
  const key = apiKey();
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function extraerTextoOpenAI(data) {
  if (typeof data === 'string') return data.trim();
  const contenido = data?.choices?.[0]?.message?.content;
  if (Array.isArray(contenido)) {
    return contenido
      .map((item) => item?.text || item?.content || '')
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return (
    contenido ||
    data?.choices?.[0]?.text ||
    data?.text ||
    data?.response ||
    ''
  ).trim();
}

async function llamarOpenAICompatible({ messages, modelo, opciones = {}, timeout = 45000 }) {
  const { data } = await axios.post(
    endpointTexto(),
    {
      model: modelo,
      messages,
      temperature: opciones.temperature ?? 0.55,
      max_tokens: opciones.max_tokens ?? opciones.maxOutputTokens ?? CONFIG.ahorroTokens?.maxTokensRespuesta ?? 360
    },
    {
      timeout,
      headers: headersJson(),
      maxBodyLength: 18 * 1024 * 1024,
      maxContentLength: 18 * 1024 * 1024
    }
  );

  const respuesta = extraerTextoOpenAI(data);
  if (!respuesta) throw new Error(`Pollinations respondió vacío con ${modelo}`);
  return respuesta;
}

export async function preguntarPollinationsTexto(texto, opciones = {}) {
  return llamarOpenAICompatible({
    modelo: opciones.model || CONFIG.modelos?.pollinationsTexto || 'openai',
    opciones,
    messages: [
      { role: 'system', content: CONFIG.promptIA },
      { role: 'user', content: limitarEntrada(texto, opciones) }
    ],
    timeout: opciones.timeoutMs || 45000
  });
}

function convertirBufferConFfmpeg(buffer, args, descripcion = 'archivo') {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) {
      reject(new Error('ffmpeg no está disponible'));
      return;
    }

    const ffmpeg = spawn(ffmpegPath, args);
    const salida = [];
    const errores = [];

    ffmpeg.stdout.on('data', (chunk) => salida.push(chunk));
    ffmpeg.stderr.on('data', (chunk) => errores.push(chunk));
    ffmpeg.on('error', reject);
    ffmpeg.on('close', (codigo) => {
      const out = Buffer.concat(salida);
      if (codigo !== 0 || out.length < 500) {
        reject(new Error(Buffer.concat(errores).toString() || `No se pudo convertir ${descripcion}`));
        return;
      }
      resolve(out);
    });

    ffmpeg.stdin.end(buffer);
  });
}

async function prepararVisualParaPollinations(buffer, mimeType = '') {
  const mime = String(mimeType || '').toLowerCase();

  if (mime.startsWith('video/') || mime.includes('gif')) {
    const frame = await convertirBufferConFfmpeg(buffer, [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', 'pipe:0',
      '-vf', 'thumbnail,scale=768:-1',
      '-frames:v', '1',
      '-f', 'mjpeg',
      'pipe:1'
    ], 'video/GIF a frame');
    return { buffer: frame, mimeType: 'image/jpeg', nota: 'Se analizó un frame representativo del video/GIF actual.' };
  }

  if (mime.includes('webp')) {
    const frame = await convertirBufferConFfmpeg(buffer, [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', 'pipe:0',
      '-frames:v', '1',
      '-f', 'mjpeg',
      'pipe:1'
    ], 'WEBP/sticker a imagen');
    return { buffer: frame, mimeType: 'image/jpeg', nota: 'Se analizó el sticker/WEBP actual como imagen.' };
  }

  return { buffer, mimeType: mimeType || 'image/jpeg', nota: '' };
}

function promptVisionEstricto({ pregunta = '', tipo = 'imagen', nota = '' } = {}) {
  return [
    'Analiza ÚNICAMENTE el archivo visual actual adjunto en este mensaje.',
    'No uses memoria, archivos anteriores, conversaciones viejas, Porsche, pollitos, gansos, stickers previos ni captions anteriores, salvo que el usuario pida comparar explícitamente.',
    'Si el usuario dice “describe esta imagen”, “qué hay aquí” o algo similar, describe el archivo adjunto actual, no el último archivo guardado.',
    'No preguntes “qué tema quieres abordar” si ya hay un archivo actual; responde directamente al contenido visible.',
    'Si no puedes ver con seguridad el contenido, dilo claramente y no inventes.',
    `Tipo de archivo actual: ${tipo}.`,
    nota ? `Nota técnica: ${nota}` : '',
    `Pedido/caption del usuario: ${pregunta || 'Describe el archivo visual actual de forma natural, breve y útil.'}`
  ].filter(Boolean).join('\n');
}

export async function analizarImagenPollinations({ buffer, mimeType, pregunta, tipo = 'imagen' }, opciones = {}) {
  const visual = await prepararVisualParaPollinations(buffer, mimeType);
  const base64 = visual.buffer.toString('base64');
  const dataUrl = `data:${visual.mimeType};base64,${base64}`;

  return llamarOpenAICompatible({
    modelo: opciones.model || CONFIG.modelos?.pollinationsVision || CONFIG.modelos?.pollinationsTexto || 'openai',
    opciones,
    timeout: opciones.timeoutMs || CONFIG.vision?.timeoutMs || 60000,
    messages: [
      {
        role: 'system',
        content: 'Eres Nexus Vision. Responde en español, breve, natural y con precisión visual. No mezcles contexto anterior.'
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: promptVisionEstricto({ pregunta, tipo, nota: visual.nota }) },
          { type: 'image_url', image_url: { url: dataUrl } }
        ]
      }
    ]
  });
}
