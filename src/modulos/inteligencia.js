// =====================================================
// MÓDULO DE INTELIGENCIA
// =====================================================
// Reglas:
// - Texto normal: Groq primero.
// - Documentos/adjuntos: Gemini, con OpenRouter y Pollinations gratuito de respaldo.
// - Visión: Gemini analiza el archivo actual, nunca conversaciones de otros chats.
// - OpenRouter: respaldo textual.
// - Si las APIs principales quedan sin tokens/cuota/créditos, Nexus se apaga solo.
// =====================================================

import { CONFIG } from '../configuracion.js';
import { analizarGemini, analizarOpenRouterVision } from '../apis/vision.js';
import { pollinationsTexto, pollinationsVision } from '../apis/pollinations-free.js';
import { preguntarGroqTexto } from '../apis/groq.js';
import { preguntarOpenRouterTexto } from '../apis/openrouter.js';
import { estado, guardarEstado } from './estado.js';
import { log } from './consola.js';
import { enviarLogOwner } from './logs-whatsapp.js';

const ERROR_TOKENS_AGOTADOS='NEXUS_TOKENS_AGOTADOS';
function fechaAhora(){return new Date().toISOString();}
export function clasificarFallo(error) {
  const status=Number(error?.response?.status);
  if(status===401||status===403)return 'autenticación o permisos';
  if(status===402)return 'créditos o facturación';
  if(status===429||error?.code==='FREE_LIMIT')return 'cuota o límite temporal';
  if(status===404||error?.code==='NO_FREE_MODEL')return 'modelo no disponible';
  if(error?.code==='NO_KEY')return 'clave no configurada';
  if(status>=500)return 'servicio remoto no disponible';
  if(error?.code==='ECONNABORTED'||error?.code==='ETIMEDOUT')return 'tiempo de espera agotado';
  return 'error de conexión o respuesta';
}
export function esErrorDeTokensOCuota(error){
  const result=clasificarFallo(error);
  return result==='créditos o facturación'||result==='cuota o límite temporal';
}
async function guardarDiagnostico(){
  try{await guardarEstado();}catch{log.warn('No se pudo guardar el diagnóstico local; no afecta la respuesta.');}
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
  await guardarDiagnostico();
}

async function marcarProveedor(nombre, disponible, error = null) {
  if (!estado.proveedores[nombre]) {
    estado.proveedores[nombre] = { disponible: true, sinTokens: false, ultimoError: null, revisadoEn: null };
  }

  estado.proveedores[nombre].disponible = disponible;
  estado.proveedores[nombre].sinTokens = !disponible && esErrorDeTokensOCuota(error);
  estado.proveedores[nombre].ultimoError = error ? clasificarFallo(error) : null;
  estado.proveedores[nombre].revisadoEn = fechaAhora();

  const estadoTexto = disponible ? 'disponible' : clasificarFallo(error);
  log.info(`Proveedor ${nombre}: ${estadoTexto}`);
  await guardarDiagnostico();
}

function proveedoresCriticos() {
  return ['groq', 'openrouter', 'pollinations'];
}

function todasLasApisSinTokens() {
  return proveedoresCriticos().every((nombre) => estado.proveedores?.[nombre]?.sinTokens === true);
}

async function manejarFalloProveedor(nombre,error){
  await marcarProveedor(nombre,false,error);
  if(todasLasApisSinTokens()){
    log.warn('Los proveedores de texto informan falta de cuota. El modo global continúa bajo control del propietario.');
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

// Texto: Groq compacto; el único respaldo textual es OpenRouter gratuito.
export async function responderTextoConIA(texto, opciones = {}) {
  try {
    const respuesta = await usarProveedor('groq', () => preguntarGroqTexto(texto, opciones));
    await guardarUltimaApi('groq-texto');
    return humanizarRespuestaIA(respuesta);
  } catch (errorGroq) {
    try {
      const respuesta = await usarProveedor('openrouter', () => preguntarOpenRouterTexto(texto, opciones));
      await guardarUltimaApi('openrouter-texto');
      return humanizarRespuestaIA(respuesta);
    } catch (_) {
      const respuesta = await usarProveedor('pollinations', () => pollinationsTexto(texto));
      await guardarUltimaApi('pollinations-texto');
      return humanizarRespuestaIA(respuesta);
    }
  }
}

// Gemini recibe únicamente adjuntos y documentos; OpenRouter es respaldo multimodal.
export async function responderAdjuntoConIA(input) {
  try {
    const respuesta = await analizarGemini(input);
    await guardarUltimaApi('gemini-'+input.tipo);
    return humanizarRespuestaIA(respuesta);
  } catch (_) {
    log.warn('Gemini no pudo analizar el adjunto; intentando respaldo visual gratuito.');
    try {
      const respuesta = await analizarOpenRouterVision(input);
      await guardarUltimaApi('openrouter-'+input.tipo);
      return humanizarRespuestaIA(respuesta);
    } catch (_) {
      try {
        const respuesta = await pollinationsVision(input);
        await guardarUltimaApi('pollinations-'+input.tipo);
        return humanizarRespuestaIA(respuesta);
      }catch(_){
        await guardarUltimaApi('vision-fallo-'+input.tipo);
        return humanizarRespuestaIA(respuestaVisionNoDisponible(input.tipo));
      }
    }
  }
}
export async function responderArchivoConIA(textoArchivo, extra = {}) {
  return responderAdjuntoConIA({tipo:'documento',pregunta:textoArchivo,...extra});
}
export async function responderImagenConIA(input) { return responderAdjuntoConIA(input); }
export async function responderMultimediaConIA(input) { return responderAdjuntoConIA(input); }

async function probarProveedor(nombre) {
  const texto = CONFIG.ahorroTokens.textoPrueba;
  const opcionesPrueba = { max_tokens: 8, maxOutputTokens: 8, temperature: 0 };

  if (nombre === 'groq') return preguntarGroqTexto(texto, opcionesPrueba);
  if (nombre === 'openrouter') return preguntarOpenRouterTexto(texto, opcionesPrueba);
  if (nombre === 'pollinations') return pollinationsTexto(texto);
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
        log.warn(`No pude comprobar ${nombre}: ${clasificarFallo(error)}`);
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
    revisarTokensYReactivar().catch((error) => log.error('Error en monitor de tokens:', clasificarFallo(error)));
  }, CONFIG.ahorroTokens.revisionAutomaticaMs);
}

export { ERROR_TOKENS_AGOTADOS };
