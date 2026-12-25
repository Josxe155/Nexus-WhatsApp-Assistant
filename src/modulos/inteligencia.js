// =====================================================
// MÓDULO DE INTELIGENCIA
// =====================================================
// Reglas:
// - Texto normal: Groq primero.
// - Documentos/archivos extraídos: Pollinations primero.
// - Imágenes/stickers/GIF/video: Pollinations Vision, solo archivo actual.
// - OpenRouter: respaldo textual.
// - Si las APIs principales quedan sin tokens/cuota/créditos, Nexus se apaga solo.
// =====================================================

import { CONFIG } from '../configuracion.js';
import { preguntarPollinationsTexto, analizarImagenPollinations } from '../apis/pollinations.js';
import { preguntarGroqTexto } from '../apis/groq.js';
import { preguntarOpenRouterTexto } from '../apis/openrouter.js';
import { estado, guardarEstado } from './estado.js';
import { log } from './consola.js';
import { enviarLogOwner } from './logs-whatsapp.js';

const ERROR_TOKENS_AGOTADOS = 'NEXUS_TOKENS_AGOTADOS';

function fechaAhora() {
  return new Date().toISOString();
}

function mensajeError(error) {
  return error?.response?.data?.error?.message ||
    error?.response?.data?.message ||
    error?.response?.data?.error ||
    error?.message ||
    String(error);
}

// Detecta errores típicos de cuota, créditos, tokens o rate limit.
// No todas las APIs usan el mismo texto, por eso se revisa status + mensaje.
export function esErrorDeTokensOCuota(error) {
  const status = error?.response?.status;
  const texto = JSON.stringify(error?.response?.data || {}).toLowerCase() + ' ' + String(error?.message || '').toLowerCase();

  return [402, 403, 429].includes(status) ||
    texto.includes('quota') ||
    texto.includes('rate limit') ||
    texto.includes('rate_limit') ||
    texto.includes('insufficient') ||
    texto.includes('credit') ||
    texto.includes('credits') ||
    texto.includes('token') ||
    texto.includes('billing') ||
    texto.includes('exceeded') ||
    texto.includes('resource exhausted') ||
    texto.includes('too many requests');
}

function limpiarRespuestaIA(texto = '') {
  // Algunos modelos razonadores pueden devolver <think>...</think>.
  // Esto jamás debe salir por WhatsApp.
  return String(texto)
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '')
    .trim();
}

function contieneEmoji(texto = '') {
  return /[\p{Extended_Pictographic}\u{1F000}-\u{1FAFF}]/u.test(texto);
}

function pareceContenidoTecnico(texto = '') {
  const t = String(texto || '').trim();
  return t.startsWith('```') || /^\s*(npm|node|git|curl|const|let|function|import|export|class|if\s*\(|for\s*\()/i.test(t);
}

function humanizarRespuestaIA(texto = '') {
  const limpio = limpiarRespuestaIA(texto);
  if (!limpio) return limpio;
  if (!CONFIG.estiloRespuestas?.emojisAutomaticos) return limpio;
  if (contieneEmoji(limpio) || pareceContenidoTecnico(limpio)) return limpio;

  const emojis = ['✨', '✅', '🙌', '💡', '😊', '👍', '🚀'];
  const indice = Math.abs([...limpio].reduce((acc, char) => acc + char.codePointAt(0), 0)) % emojis.length;
  return `${emojis[indice]} ${limpio}`;
}

function respuestaVisionNoDisponible(tipo = 'contenido visual') {
  const nombre = {
    imagen: 'la imagen actual',
    sticker: 'el sticker actual',
    gif: 'el GIF actual',
    video: 'el video actual',
    multimedia: 'el contenido visual actual'
  }[tipo] || `el ${tipo} actual`;

  return `No pude analizar ${nombre} directamente ahora mismo. Mejor no invento ni mezclo con archivos anteriores; reenvíalo o mándalo como imagen/video normal y lo reviso otra vez. 👀`;
}

async function guardarUltimaApi(nombre) {
  estado.estadisticas.ultimaApi = nombre;
  await guardarEstado();
}

async function marcarProveedor(nombre, disponible, error = null) {
  if (!estado.proveedores[nombre]) {
    estado.proveedores[nombre] = { disponible: true, sinTokens: false, ultimoError: null, revisadoEn: null };
  }

  estado.proveedores[nombre].disponible = disponible;
  estado.proveedores[nombre].sinTokens = !disponible;
  estado.proveedores[nombre].ultimoError = error ? mensajeError(error).slice(0, 300) : null;
  estado.proveedores[nombre].revisadoEn = fechaAhora();

  const estadoTexto = disponible ? 'disponible' : 'sin tokens/cuota';
  log.info(`Proveedor ${nombre}: ${estadoTexto}`);
  await guardarEstado();
}

function proveedoresCriticos() {
  return ['groq', 'pollinations', 'openrouter'];
}

function todasLasApisSinTokens() {
  return proveedoresCriticos().every((nombre) => estado.proveedores?.[nombre]?.sinTokens === true);
}

async function apagarPorTokensSiHaceFalta() {
  if (!CONFIG.ahorroTokens.desactivarSiTodasLasApisSinTokens) return;
  if (!todasLasApisSinTokens()) return;

  const yaEstabaApagadaAutomaticamente = estado.apagadaAutomaticamentePorTokens === true;

  estado.iaActiva = false;
  estado.apagadaAutomaticamentePorTokens = true;

  if (!yaEstabaApagadaAutomaticamente) {
    estado.estadisticas.apagadosPorTokens = (estado.estadisticas.apagadosPorTokens || 0) + 1;
  }

  await guardarEstado();

  const mensaje = 'Groq, Pollinations y OpenRouter están sin tokens/cuota/créditos. Nexus se desactivó automáticamente.';
  const error = new Error(mensaje);
  error.code = ERROR_TOKENS_AGOTADOS;
  log.error(mensaje);

  if (!yaEstabaApagadaAutomaticamente && CONFIG.logsWhatsapp.avisarSinTokens) {
    await enviarLogOwner('🚫 Groq, Pollinations y OpenRouter están sin tokens/cuota/créditos. Nexus AI se desactivó automáticamente.');
  }

  throw error;
}

async function manejarFalloProveedor(nombre, error) {
  if (esErrorDeTokensOCuota(error)) {
    await marcarProveedor(nombre, false, error);
    await apagarPorTokensSiHaceFalta();
  } else {
    log.warn(`${nombre} falló por error normal: ${mensajeError(error)}`);
  }
}

async function usarProveedor(nombre, funcion) {
  try {
    const respuesta = await funcion();
    await marcarProveedor(nombre, true, null);
    return respuesta;
  } catch (error) {
    await manejarFalloProveedor(nombre, error);
    throw error;
  }
}

// Texto normal de WhatsApp: Groq sigue siendo la IA principal; Pollinations queda como respaldo antes de OpenRouter.
export async function responderTextoConIA(texto, opciones = {}) {
  try {
    log.bot('Usando Groq para texto corto');
    const respuesta = await usarProveedor('groq', () => preguntarGroqTexto(texto, opciones));
    await guardarUltimaApi('groq-texto');
    return humanizarRespuestaIA(respuesta);
  } catch (errorGroq) {
    if (errorGroq.code === ERROR_TOKENS_AGOTADOS) throw errorGroq;
    log.warn(`Groq no respondió. Usando Pollinations como respaldo: ${mensajeError(errorGroq)}`);

    try {
      const respuesta = await usarProveedor('pollinations', () => preguntarPollinationsTexto(texto, opciones));
      await guardarUltimaApi('pollinations-texto');
      return humanizarRespuestaIA(respuesta);
    } catch (errorPollinations) {
      if (errorPollinations.code === ERROR_TOKENS_AGOTADOS) throw errorPollinations;
      log.warn(`Pollinations no respondió. Usando OpenRouter como respaldo: ${mensajeError(errorPollinations)}`);

      const respuesta = await usarProveedor('openrouter', () => preguntarOpenRouterTexto(texto, opciones));
      await guardarUltimaApi('openrouter-respaldo');
      return humanizarRespuestaIA(respuesta);
    }
  }
}

// Documentos y archivos con texto extraído: Pollinations es la IA principal.
export async function responderArchivoConIA(textoArchivo) {
  try {
    log.bot('Usando Pollinations para archivo/documento');
    const respuesta = await usarProveedor('pollinations', () => preguntarPollinationsTexto(textoArchivo));
    await guardarUltimaApi('pollinations-archivo');
    return humanizarRespuestaIA(respuesta);
  } catch (errorPollinations) {
    if (errorPollinations.code === ERROR_TOKENS_AGOTADOS) throw errorPollinations;
    log.warn(`Pollinations no respondió. Usando OpenRouter como respaldo: ${mensajeError(errorPollinations)}`);

    const respuesta = await usarProveedor('openrouter', () => preguntarOpenRouterTexto(textoArchivo));
    await guardarUltimaApi('openrouter-respaldo');
    return humanizarRespuestaIA(respuesta);
  }
}

// Imágenes/stickers: Pollinations Vision analiza solo el archivo actual.
export async function responderImagenConIA({ buffer, mimeType, pregunta, tipo = 'imagen' }) {
  try {
    log.bot(`Usando Pollinations Vision para ${tipo}`);
    const respuesta = await usarProveedor('pollinations', () => analizarImagenPollinations({
      buffer,
      mimeType,
      pregunta,
      tipo
    }, { temperature: CONFIG.vision?.temperature ?? 0.2 }));
    await guardarUltimaApi(`pollinations-${tipo}`);
    return humanizarRespuestaIA(respuesta);
  } catch (errorPollinations) {
    if (errorPollinations.code === ERROR_TOKENS_AGOTADOS) throw errorPollinations;

    // Importante: no usamos OpenRouter textual para visión porque no recibe la imagen.
    // Eso era lo que mezclaba Porsche, pollitos, gansos y archivos anteriores.
    log.warn(`Pollinations Vision no pudo analizar ${tipo}; no usaré respaldo textual para evitar alucinaciones: ${mensajeError(errorPollinations)}`);
    await guardarUltimaApi(`vision-fallo-${tipo}`);
    return humanizarRespuestaIA(respuestaVisionNoDisponible(tipo));
  }
}

// Videos/GIFs entrantes: Pollinations analiza un frame representativo del archivo actual.
export async function responderMultimediaConIA({ buffer, mimeType, pregunta, tipo = 'multimedia' }) {
  try {
    log.bot(`Usando Pollinations Vision para ${tipo}`);
    const respuesta = await usarProveedor('pollinations', () => analizarImagenPollinations({
      buffer,
      mimeType,
      pregunta,
      tipo
    }, { temperature: CONFIG.vision?.temperature ?? 0.2 }));
    await guardarUltimaApi(`pollinations-${tipo}`);
    return humanizarRespuestaIA(respuesta);
  } catch (errorPollinations) {
    if (errorPollinations.code === ERROR_TOKENS_AGOTADOS) throw errorPollinations;

    log.warn(`Pollinations no pudo analizar ${tipo}; no usaré respaldo textual para evitar mezclar archivos anteriores: ${mensajeError(errorPollinations)}`);
    await guardarUltimaApi(`vision-fallo-${tipo}`);
    return humanizarRespuestaIA(respuestaVisionNoDisponible(tipo));
  }
}

async function probarProveedor(nombre) {
  const texto = CONFIG.ahorroTokens.textoPrueba;
  const opcionesPrueba = { max_tokens: 8, maxOutputTokens: 8, temperature: 0 };

  if (nombre === 'groq') return preguntarGroqTexto(texto, opcionesPrueba);
  if (nombre === 'pollinations') return preguntarPollinationsTexto(texto, opcionesPrueba);
  if (nombre === 'openrouter') return preguntarOpenRouterTexto(texto, opcionesPrueba);
  throw new Error(`Proveedor desconocido: ${nombre}`);
}

// Revisa si alguna API volvió a tener tokens/créditos.
// Si Nexus se apagó automáticamente por tokens y una API funciona, se reactiva solo.
export async function revisarTokensYReactivar() {
  log.info('Revisando tokens/cuota de APIs...');

  let algunaDisponible = false;

  for (const nombre of proveedoresCriticos()) {
    try {
      await probarProveedor(nombre);
      await marcarProveedor(nombre, true, null);
      algunaDisponible = true;
      log.ok(`${nombre} volvió a responder correctamente.`);
    } catch (error) {
      if (esErrorDeTokensOCuota(error)) {
        await marcarProveedor(nombre, false, error);
      } else {
        log.warn(`No pude comprobar ${nombre}: ${mensajeError(error)}`);
      }
    }
  }

  if (algunaDisponible && estado.apagadaAutomaticamentePorTokens) {
    estado.iaActiva = true;
    estado.apagadaAutomaticamentePorTokens = false;
    estado.estadisticas.reactivacionesPorTokens = (estado.estadisticas.reactivacionesPorTokens || 0) + 1;
    await guardarEstado();
    log.ok('Nexus AI se reactivó automáticamente porque ya hay tokens/créditos disponibles.');
    if (CONFIG.logsWhatsapp.avisarReactivacion) {
      await enviarLogOwner('✅ Nexus AI se reactivó automáticamente. Ya hay al menos una API disponible.');
    }
  }

  if (!algunaDisponible) {
    log.warn('Las APIs siguen sin tokens/cuota o no respondieron. Nexus seguirá apagado si fue apagado automáticamente.');
  }
}

export function iniciarMonitorDeTokens() {
  if (!CONFIG.ahorroTokens.revisionAutomaticaMs) return;

  log.info(`Monitor de tokens activo. Revisión cada ${Math.round(CONFIG.ahorroTokens.revisionAutomaticaMs / 60000)} minutos.`);

  setInterval(() => {
    revisarTokensYReactivar().catch((error) => log.error('Error en monitor de tokens:', mensajeError(error)));
  }, CONFIG.ahorroTokens.revisionAutomaticaMs);
}

export { ERROR_TOKENS_AGOTADOS };
