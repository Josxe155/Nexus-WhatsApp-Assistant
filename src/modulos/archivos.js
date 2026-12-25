// MÓDULO DE ARCHIVOS
// - Lee imágenes, videos, GIFs, stickers, audios, PDF, DOCX y textos.
// - Los documentos se preparan como texto para la IA.
// - Gemini procesa el archivo actual; OpenRouter es respaldo gratuito.
// - Si el usuario responde a una imagen/video/sticker/GIF citado con “describe esto”, Nexus analiza el medio citado.

import { downloadMediaMessage } from '@whiskeysockets/baileys';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import mammoth from 'mammoth';
import { CONFIG } from '../configuracion.js';
import { transcribirAudioGroq } from '../apis/groq.js';

function recortar(texto) {
  if (!texto) return '';
  return texto.length > CONFIG.ahorroTokens.maxCaracteresArchivo
    ? `${texto.slice(0, CONFIG.ahorroTokens.maxCaracteresArchivo)}\n\n[Texto recortado por límite interno]`
    : texto;
}

function excedeLimiteVision(buffer) {
  const max = CONFIG.multimediaEntrante?.maxBytesVision || 12 * 1024 * 1024;
  return buffer?.length > max;
}

function desenvolverMensaje(message = {}) {
  let m=message;
  for(let i=0;i<6;i++){
    const next=m?.ephemeralMessage?.message || m?.documentWithCaptionMessage?.message;
    if(!next)break;
    m=next;
  }
  return m||{};
}
function contieneVisualizacionUnica(message={}){
  let m=message;
  for(let i=0;i<8&&m;i++){
    if(m.viewOnceMessage||m.viewOnceMessageV2||m.viewOnceMessageV2Extension||m.imageMessage?.viewOnce||m.videoMessage?.viewOnce||m.audioMessage?.viewOnce)return true;
    m=m.ephemeralMessage?.message||m.documentWithCaptionMessage?.message;
  }
  return false;
}

function contextInfoDeMensaje(message = {}) {
  const m = desenvolverMensaje(message);
  return (
    m?.extendedTextMessage?.contextInfo ||
    m?.imageMessage?.contextInfo ||
    m?.videoMessage?.contextInfo ||
    m?.documentMessage?.contextInfo ||
    m?.stickerMessage?.contextInfo ||
    null
  );
}

function obtenerMensajeCitado(message = {}) {
  const ctx = contextInfoDeMensaje(message);
  if (!ctx?.quotedMessage || contieneVisualizacionUnica(ctx.quotedMessage)) return null;
  return {
    contextInfo: ctx,
    message: desenvolverMensaje(ctx.quotedMessage)
  };
}

export function obtenerTextoMensaje(message) {
  const m = desenvolverMensaje(message);
  return (
    m?.conversation ||
    m?.extendedTextMessage?.text ||
    m?.imageMessage?.caption ||
    m?.videoMessage?.caption ||
    m?.documentMessage?.caption ||
    ''
  ).trim();
}

export function esTextoSoloEmojis(texto = '') {
  const limpio = String(texto || '').trim();
  if (!limpio) return false;

  const sinSeparadores = limpio.replace(/[\s\uFE0E\uFE0F\u200D]/gu, '');
  if (!sinSeparadores) return false;

  if (/[\p{L}\p{N}]/u.test(sinSeparadores.replace(/[0-9#*]\u20E3/gu, ''))) return false;

  return /[\p{Extended_Pictographic}❤♥☺☹☠☝✌✍✨⭐☀☁☂☃☎☑☢☣☮☯☸♈-♓⚠⚡⚽⚾⛄⛅⛈⛎⛔⛪⛰⛱⛲⛳⛴⛵⛽✅❌❓❗➕➖➗➡⬅⬆⬇]/u.test(limpio);
}

export function tipoDeMensaje(message) {
  const m = desenvolverMensaje(message);
  if (m?.imageMessage) return 'imagen';
  if (m?.stickerMessage) return 'sticker';
  if (m?.audioMessage) return 'audio';
  if (m?.documentMessage) return 'documento';
  if (m?.videoMessage?.gifPlayback) return 'gif';
  if (m?.videoMessage) return 'video';
  const texto = obtenerTextoMensaje(m);
  if (esTextoSoloEmojis(texto)) return 'emoji';
  if (texto) return 'texto';
  return 'otro';
}

export async function leerStreamAcotado(stream,maxBytes){
  const chunks=[];
  let total=0;
  try{
    for await(const chunk of stream){
      const bytes=Buffer.from(chunk);
      total+=bytes.length;
      if(total>maxBytes)throw new Error('Multimedia superior al límite permitido.');
      chunks.push(bytes);
    }
    if(!total)throw new Error('Multimedia vacío.');
    return Buffer.concat(chunks,total);
  }finally{stream?.destroy?.();}
}
export async function descargarArchivo(sock, msg) {
  if (!sock) throw new Error('La conexión Baileys es necesaria para descargar multimedia.');
  const m = desenvolverMensaje(msg?.message);
  const media = m?.imageMessage || m?.videoMessage || m?.stickerMessage || m?.audioMessage || m?.documentMessage;
  const declared = Number(media?.fileLength || 0);
  const maxBytes = m?.documentMessage ? 16 * 1024 * 1024 : 12 * 1024 * 1024;
  if (declared > maxBytes) throw new Error(`Archivo demasiado grande: máximo ${Math.floor(maxBytes / 1048576)} MB.`);
  if(contieneVisualizacionUnica(msg?.message))throw new Error('No se descargan medios de visualización única.');
  const stream = await downloadMediaMessage(
    msg,
    'stream',
    {},
    {
      logger: sock.logger,
      reuploadRequest: sock.updateMediaMessage
    }
  );
  return leerStreamAcotado(stream,maxBytes);
}

function textoPideAnalisisVisual(texto = '') {
  const t = String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  return /\b(describe|describeme|analiza|analizame|mira|ves|ver|foto|imagen|video|gif|sticker|pegatina|meme|que hay|que aparece|que sale|que es|esta imagen|este video|este sticker|este gif|esto|esa|ese)\b/.test(t);
}

function construirMsgCitado(msgOriginal, citado) {
  const ctx = citado.contextInfo || {};
  return {
    key: {
      remoteJid: msgOriginal.key.remoteJid,
      id: ctx.stanzaId,
      participant: ctx.participant,
      fromMe: false
    },
    message: citado.message
  };
}

async function prepararVisual(sock, msgDescarga, message, tipo, texto = '', citado = false) {
  if(message?.imageMessage?.viewOnce || message?.videoMessage?.viewOnce || message?.audioMessage?.viewOnce) return {tipo:'no_soportado',texto:'Este archivo es de visualización única; envíalo como archivo normal si deseas que lo analice.'};
  if (tipo === 'imagen') {
    const buffer = await descargarArchivo(sock, msgDescarga);
    const mimeType = message.imageMessage.mimetype || 'image/jpeg';
    return { tipo, texto, buffer, mimeType, citado };
  }

  if (tipo === 'sticker') {
    const buffer = await descargarArchivo(sock, msgDescarga);
    const mimeType = message.stickerMessage.mimetype || 'image/webp';
    return {
      tipo,
      texto: texto || 'El usuario envió un sticker. Analiza lo visible y responde de forma natural, breve y con contexto emocional si se entiende.',
      buffer,
      mimeType,
      animado: Boolean(message.stickerMessage.isAnimated),
      citado
    };
  }

  if (tipo === 'gif') {
    const buffer = await descargarArchivo(sock, msgDescarga);
    const mimeType = message.videoMessage.mimetype || 'video/mp4';
    const baseTexto = texto
      ? `El usuario envió/respondió a un GIF con esta petición o caption actual: ${texto}`
      : 'El usuario envió un GIF sin texto. Analiza lo visible y responde de forma natural y breve.';

    if (excedeLimiteVision(buffer)) {
      return {
        tipo,
        texto: `${baseTexto}\n\nEl GIF pesa demasiado para analizarlo directamente. No inventes ni uses archivos anteriores; pide que lo reenvíe más ligero si hace falta.`,
        mimeType,
        demasiadoGrande: true,
        citado
      };
    }

    return { tipo, texto: baseTexto, buffer, mimeType, animado: true, citado };
  }

  if (tipo === 'video') {
    const buffer = await descargarArchivo(sock, msgDescarga);
    const mimeType = message.videoMessage.mimetype || 'video/mp4';
    const baseTexto = texto
      ? `El usuario envió/respondió a un video con esta petición o caption actual: ${texto}`
      : 'El usuario envió un video sin texto. Analiza lo visible y responde de forma natural y breve.';

    if (excedeLimiteVision(buffer)) {
      return {
        tipo,
        texto: `${baseTexto}\n\nEl video pesa demasiado para analizarlo directamente. No inventes ni uses archivos anteriores; pide que lo reenvíe más ligero si hace falta.`,
        mimeType,
        demasiadoGrande: true,
        citado
      };
    }

    return { tipo, texto: baseTexto, buffer, mimeType, citado };
  }

  return null;
}

export function docxDentroDeLimite(buffer,maxBytes=32*1024*1024){
  // Revisar el total descomprimido declarado antes de entregar el ZIP a Mammoth.
  if(!Buffer.isBuffer(buffer)||buffer.length<22)return false;
  const eocd=buffer.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));
  if(eocd<0||eocd+22>buffer.length)return false;
  const count=buffer.readUInt16LE(eocd+10);
  const size=buffer.readUInt32LE(eocd+12);
  let pos=buffer.readUInt32LE(eocd+16),total=0;
  if(count===0||count>2000||pos+size>eocd)return false;
  const end=pos+size;
  for(let i=0;i<count;i++){
    if(pos+46>end||buffer.readUInt32LE(pos)!==0x02014b50)return false;
    const size=buffer.readUInt32LE(pos+24);
    total+=size;
    if(total>maxBytes)return false;
    pos+=46+buffer.readUInt16LE(pos+28)+buffer.readUInt16LE(pos+30)+buffer.readUInt16LE(pos+32);
    if(pos>end)return false;
  }
  return pos===end;
}
async function prepararDocumento(sock, msg, message, texto = '') {
  const buffer = await descargarArchivo(sock, msg);
  const doc = message.documentMessage;
  const nombre = String(doc.fileName || 'documento').replace(/[\r\n\x00-\x1f]/g, ' ').slice(0, 180);
  const mime = doc.mimetype || '';

  if (mime.startsWith('image/') || mime.startsWith('video/')) return {tipo:mime.startsWith('image/')?'imagen':'video',texto,buffer,mimeType:mime};
  let contenido = '';
  const isPdf = mime.includes('pdf') || nombre.toLowerCase().endsWith('.pdf');
  if (isPdf) {
    try { const data = await pdf(buffer,{max:30}); contenido = data.text || ''; } catch (_) { /* Gemini puede leer PDF escaneado. */ }
    return {tipo:'documento',texto: `Analiza este PDF: ${nombre}. ${texto || 'Describe su contenido.'}`,buffer,mimeType:'application/pdf',extractedText:recortar(contenido)};
  } else if (mime.includes('wordprocessingml') || nombre.toLowerCase().endsWith('.docx')) {
    if(!docxDentroDeLimite(buffer))return {tipo:'no_soportado',texto:'Este DOCX supera los límites de extracción; envíalo como PDF o texto.'};
    const data = await mammoth.extractRawText({ buffer });
    contenido = data.value || '';
  } else if (/\.(txt|md|csv|json|js|html|css|py)$/i.test(nombre) || mime.startsWith('text/')) {
    contenido = buffer.toString('utf8');
  } else {
    return { tipo: 'no_soportado', texto: `No puedo leer el contenido de ${nombre} (${mime || 'tipo desconocido'}). Envíalo en PDF, DOCX o texto.` };
  }

  return {
    tipo: 'documento',
    texto: `El usuario envió un documento llamado "${nombre}".${texto ? ` Petición/caption actual: ${texto}` : ''}\n\nContenido extraído:\n\n${recortar(contenido)}`
  };
}

export async function prepararContenidoUsuario(sock, msg) {
  const original = msg?.message || {};
  const special = contieneVisualizacionUnica(original);
  const message = desenvolverMensaje(original);
  if (special || message?.imageMessage?.viewOnce || message?.videoMessage?.viewOnce || message?.audioMessage?.viewOnce) {
    return {tipo:'no_soportado',texto:'Los medios de visualización única no se analizan. Si quieres que lo revise, envíalo como archivo normal.'};
  }
  const tipo = tipoDeMensaje(message);
  const texto = obtenerTextoMensaje(message);

  // Caso clave: el usuario responde a una imagen/video/sticker/GIF con “descríbeme esto”.
  // Aquí Nexus debe analizar el medio citado, no el último archivo guardado en memoria.
  const citado = obtenerMensajeCitado(message);
  const tipoCitado = citado?.message ? tipoDeMensaje(citado.message) : 'otro';
  if (citado && ['imagen', 'video', 'gif', 'sticker'].includes(tipoCitado) && textoPideAnalisisVisual(texto)) {
    const msgCitado = construirMsgCitado(msg, citado);
    const visualCitado = await prepararVisual(sock, msgCitado, citado.message, tipoCitado, texto, true);
    if (visualCitado) return visualCitado;
  }

  if (tipo === 'texto') return { tipo, texto };

  if (tipo === 'emoji') {
    return {
      tipo,
      texto: `El usuario envió estos emojis: ${texto}. Coméntalos de forma natural, breve y según la intención probable.`
    };
  }

  if (['imagen', 'video', 'gif', 'sticker'].includes(tipo)) {
    const visual = await prepararVisual(sock, msg, message, tipo, texto, false);
    if (visual) return visual;
  }

  if (tipo === 'audio') {
    const buffer = await descargarArchivo(sock, msg);
    try {
      const transcripcion = await transcribirAudioGroq({ buffer, filename: 'audio-whatsapp.ogg' });
      return { tipo, texto: `El usuario envió este audio transcrito:\n\n${transcripcion}` };
    } catch (error) {
      return {
        tipo,
        texto: `El usuario envió un audio de voz, pero no pude transcribirlo correctamente. Responde breve y pide que lo repita o lo escriba si es necesario.`
      };
    }
  }

  if (tipo === 'documento') {
    return prepararDocumento(sock, msg, message, texto);
  }

  return { tipo, texto: '' };
}
