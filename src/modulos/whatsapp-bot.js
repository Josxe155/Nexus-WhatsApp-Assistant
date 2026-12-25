// =====================================================
// BOT DE WHATSAPP - NEXUS AI
// =====================================================
// Controla conexión, comandos owner, prefijo privado Nexus,
// blacklist dinámica, contexto, escritura, acciones limitadas y respuestas IA.
// =====================================================

import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import Pino from 'pino';
import qrcode from 'qrcode-terminal';
import fs from 'node:fs/promises';
import { CONFIG } from '../configuracion.js';
import { log } from './consola.js';
import { estado, guardarEstado, guardarHistorial, sumarEstadistica } from './estado.js';
import { prepararContenidoUsuario, obtenerTextoMensaje } from './archivos.js';
import { responderTextoConIA, responderImagenConIA, responderArchivoConIA, responderMultimediaConIA, ERROR_TOKENS_AGOTADOS } from './inteligencia.js';
import { registrarSockParaLogs, enviarLogOwner, iniciarLogsPeriodicos } from './logs-whatsapp.js';
import { enviarRespuestaConAudio } from './tts.js';
import { iniciarMonitorRecordatorios, guardarRecordatorio, ayudaRecordatorio } from './recordatorios.js';
import { agregarChatBlacklist, quitarChatBlacklist, chatEstaSilenciado } from './blacklist-dinamica.js';
import { construirContextoWebSiHaceFalta } from './busqueda-web.js';
import { manejarAccionEspecial, usuarioQuiereHablarConOwner, respuestaOwnerNoDisponible } from './acciones-whatsapp.js';
import { manejarSolicitudMedia, textoAyudaMedia } from './generacion-media.js';
import {
  registrarUsuario,
  guardarEstadoChatFirebase,
  guardarMensajeMemoria,
  guardarArchivoMemoria,
  aprenderDeMensaje,
  construirEntradaConMemoria
} from './memoria-total.js';

let sock = null;
const cacheGrupos = new Map();
const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizarNumero(jid = '') {
  return jid.split('@')[0].replace(/\D/g, '');
}

function esOwner(jid, msg = null) {
  if (msg?.key?.fromMe) return true;

  const posiblesJids = [
    jid,
    msg?.key?.participant,
    msg?.participant,
    msg?.participantPn
  ].filter(Boolean);

  const numeros = posiblesJids.map(normalizarNumero);
  if (numeros.includes(CONFIG.owner_id)) return true;
  if (CONFIG.owner_lid && numeros.includes(String(CONFIG.owner_lid).replace(/\D/g, ''))) return true;
  if ((CONFIG.owner_jids || []).some((ownerJid) => posiblesJids.includes(ownerJid))) return true;

  return false;
}

function jidOwnerPrivado() {
  return `${CONFIG.owner_id}@s.whatsapp.net`;
}

function textoNormalizado(texto = '') {
  return String(texto).trim().toLowerCase();
}

function esGrupoJid(jid = '') {
  return jid.endsWith('@g.us');
}

function detectarPrefijoGenerico(texto = '', config = {}) {
  const original = String(texto || '').trim();
  if (!config?.activado && !config?.activada) return { llamado: false, textoSinPrefijo: original };
  if (!original) return { llamado: false, textoSinPrefijo: original };

  const prefijos = config.prefijos || ['nexus'];
  for (const prefijo of prefijos) {
    const limpioPrefijo = String(prefijo || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!limpioPrefijo) continue;

    const patron = new RegExp(`^${limpioPrefijo}(?:[\\s,:;.!?¿¡-]+|$)`, 'iu');
    const match = original.match(patron);
    if (match) {
      const textoSinPrefijo = original.slice(match[0].length).trim();
      return {
        llamado: true,
        textoSinPrefijo: textoSinPrefijo || 'Responde de forma natural. El usuario solo llamó a Nexus por su nombre.',
        prefijo: match[0].trim()
      };
    }
  }

  return { llamado: false, textoSinPrefijo: original };
}

function detectarPrefijoNexus(texto = '') {
  return detectarPrefijoGenerico(texto, CONFIG.activacionPorPrefijo);
}

function detectarPrefijoOwner(texto = '') {
  return detectarPrefijoGenerico(texto, CONFIG.prefijoOwner);
}

function debeResponderPorPrefijo(jid, contenido) {
  if (!CONFIG.activacionPorPrefijo?.activada) return { responder: true, texto: contenido.texto };

  const detector = detectarPrefijoNexus(contenido.texto);
  const grupo = esGrupoJid(jid);
  const requierePrefijo = grupo
    ? CONFIG.activacionPorPrefijo.requerirEnGrupos
    : CONFIG.activacionPorPrefijo.requerirEnPrivados;

  if (requierePrefijo && !detector.llamado) {
    return { responder: false, texto: contenido.texto, motivo: 'sin_prefijo_nexus' };
  }

  const texto = detector.llamado && CONFIG.activacionPorPrefijo.quitarPrefijoDelMensaje
    ? detector.textoSinPrefijo
    : contenido.texto;

  return { responder: true, texto, llamadoPorPrefijo: detector.llamado };
}

async function obtenerNombreGrupo(jid) {
  if (!jid.endsWith('@g.us')) return '';
  if (cacheGrupos.has(jid)) return cacheGrupos.get(jid);

  try {
    const metadata = await sock.groupMetadata(jid);
    const nombre = metadata?.subject || '';
    cacheGrupos.set(jid, nombre);
    return nombre;
  } catch (error) {
    log.warn(`No pude leer el nombre del grupo ${jid}: ${error.message}`);
    return '';
  }
}

async function obtenerNombreDetectado(jid, msg = null) {
  if (esGrupoJid(jid)) {
    return await obtenerNombreGrupo(jid);
  }

  return String(
    msg?.pushName ||
    msg?.verifiedBizName ||
    msg?.message?.contactMessage?.displayName ||
    ''
  ).trim();
}

function datosEstadoConNombre(jid, datos = {}, nombreDetectado = '') {
  const salida = {
    ...datos,
    tipoChat: esGrupoJid(jid) ? 'grupo' : 'privado'
  };

  if (nombreDetectado) salida.nombreDetectado = nombreDetectado;
  return salida;
}

async function estaEnBlacklist(jid) {
  if (!CONFIG.blacklist.activada) return false;
  const numero = normalizarNumero(jid);
  const esGrupo = jid.endsWith('@g.us');

  if (CONFIG.blacklist.ignorarEstadosWhatsApp && jid === 'status@broadcast') return true;
  if (CONFIG.blacklist.ignorarTodosLosGrupos && esGrupo) return true;
  if (CONFIG.blacklist.numerosIgnorados.includes(numero)) return true;
  if (CONFIG.blacklist.chatsIgnorados.includes(jid)) return true;
  if (await chatEstaSilenciado(jid)) return true;

  if (esGrupo) {
    const nombreGrupo = await obtenerNombreGrupo(jid);
    const nombreGrupoNormalizado = textoNormalizado(nombreGrupo);

    const nombresExactos = CONFIG.blacklist.nombresDeGruposIgnorados || [];
    const coincideNombreExacto = nombresExactos.map(textoNormalizado).includes(nombreGrupoNormalizado);

    if (coincideNombreExacto) {
      log.info(`Grupo ignorado por nombre exacto: ${nombreGrupo}`);
      return true;
    }

    const palabras = CONFIG.blacklist.palabrasEnNombreGrupoIgnoradas || [];
    const coincidePalabra = palabras
      .map(textoNormalizado)
      .filter(Boolean)
      .some((palabra) => nombreGrupoNormalizado.includes(palabra));

    if (coincidePalabra) {
      log.info(`Grupo ignorado por palabra en nombre: ${nombreGrupo}`);
      return true;
    }
  }

  return false;
}

async function enviarTexto(jid, texto, quoted = null) {
  return sock.sendMessage(jid, { text: texto }, quoted ? { quoted } : undefined);
}

async function editarMensajePropio(jid, mensajeEnviado, textoNuevo) {
  if (!mensajeEnviado?.key) return null;
  return sock.sendMessage(jid, { text: textoNuevo, edit: mensajeEnviado.key });
}

async function reaccionar(jid, msg, emoji) {
  await sock.sendMessage(jid, {
    react: {
      text: emoji,
      key: msg.key
    }
  });
}

async function marcarEscribiendo(jid) {
  try {
    await sock.sendPresenceUpdate('composing', jid);
  } catch {
    // No todas las sesiones permiten presencia; si falla, no afecta la respuesta.
  }
}

async function pausarEscritura(jid) {
  try {
    await sock.sendPresenceUpdate('paused', jid);
  } catch {
    // Silencioso a propósito.
  }
}

function textoHelp() {
  return (
    '📌 *Comandos de Nexus*\n\n' +
    '👑 *Owner*\n' +
    '• `.on` — activar la IA\n' +
    '• `.off` — apagar la IA sin cerrar sesión\n' +
    '• `.status` — ver estado de IA, APIs, TTS y recordatorios\n' +
    '• `.mute` — silenciar este chat/grupo 🔇\n' +
    '• `.unmute` — quitar silencio de este chat/grupo 🔊\n' +
    '• `Nexus [pregunta]` — invocar la IA desde tu propio WhatsApp\n\n' +
    '👥 *Usuarios*\n' +
    '• `.recordatorio texto | hora` — crear recordatorio ⏰\n' +
    '• `.media` — ayuda para imágenes, stickers, GIFs y video 🎨\n' +
    '• `.imagen prompt` — generar imagen 🖼️\n' +
    '• `.sticker prompt` — generar sticker ✨\n' +
    '• `.nexus` — ver ficha/registro de funciones Nexus\n' +
    '• `.help` — ver esta ayuda'
  );
}

function textoRegistroNexus() {
  const proveedores = Object.entries(estado.proveedores || {})
    .map(([nombre, info]) => `${nombre}: ${info?.sinTokens ? 'sin tokens ❌' : 'ok ✅'}`)
    .join(' | ');

  return (
    '🧠 *Registro Nexus AI*\n\n' +
    `• IA: ${estado.iaActiva ? 'activa ✅' : 'apagada ❌'}\n` +
    `• APIs texto/visión: ${proveedores || 'sin datos'}\n` +
    `• Multimedia: ${CONFIG.generacionMedia?.activada ? 'activa 🎨' : 'apagada'} (${CONFIG.generacionMedia?.proveedorPrincipal || 'sin proveedor'})\n` +
    `• TTS: ${CONFIG.tts.activado ? `activo 🔊 máx. ${CONFIG.tts.maxDuracionSegundos || 60}s` : 'apagado'}\n` +
    `• Recordatorios: ${CONFIG.firebase.recordatorios?.activados ? 'activos ⏰' : 'apagados'} ${CONFIG.firebase.recordatorios?.usarRespaldoLocal !== false ? '+ respaldo local ✅' : ''}\n` +
    `• Contexto: ${CONFIG.contexto?.detectarCambioTema ? 'detecta cambios de tema ✅' : 'normal'}\n\n` +
    'Funciones: chat normal, memoria por chat, Pollinations Vision para imagen/video/sticker/GIF, documentos por Pollinations, web contextual, stickers/imágenes, encuestas, contactos permitidos, eventos y comandos owner. 🚀'
  );
}


async function manejarComando(jid, msg, texto) {
  const limpio = String(texto || '').trim().toLowerCase();
  if (!limpio.startsWith('.')) return false;

  const {
    activar,
    desactivar,
    estado: comandoEstado,
    ayuda,
    silenciar,
    activarChat,
    recordatorio: comandoRecordatorio,
    registro,
    media
  } = CONFIG.comandos;

  if (limpio === ayuda) {
    await enviarTexto(jid, textoHelp(), msg);
    return true;
  }

  if (limpio === registro) {
    await enviarTexto(jid, textoRegistroNexus(), msg);
    return true;
  }

  if (limpio === media) {
    await enviarTexto(jid, textoAyudaMedia(), msg);
    return true;
  }

  if (limpio === comandoRecordatorio || limpio.startsWith(`${comandoRecordatorio} `)) {
    const guardado = await guardarRecordatorio(jid, texto);
    if (guardado?.necesitaAyuda) {
      await enviarTexto(jid, ayudaRecordatorio(), msg);
    } else if (guardado) {
      await reaccionar(jid, msg, CONFIG.reacciones.recordatorio);
      await guardarMensajeMemoria(jid, 'usuario', texto, { tipoEvento: 'recordatorio_solicitado' });
      await guardarMensajeMemoria(jid, 'nexus', `Recordatorio guardado: ${guardado.texto}`, { tipoEvento: 'recordatorio_guardado' });
      await enviarTexto(jid, `Listo ✅ Te lo recuerdo el ${guardado.fechaTexto || 'momento indicado'} ⏰`, msg);
    } else {
      await reaccionar(jid, msg, CONFIG.reacciones.fallo);
      await enviarTexto(jid, ayudaRecordatorio(), msg);
    }
    return true;
  }

  const comandosOwner = [activar, desactivar, comandoEstado, silenciar, activarChat];
  if (!comandosOwner.includes(limpio)) return false;

  if (!esOwner(jid, msg)) {
    await reaccionar(jid, msg, CONFIG.reacciones.fallo);
    log.warn(`Comando rechazado. Usuario no autorizado: ${jid}`);
    return true;
  }

  try {
    if (limpio === activar) {
      estado.iaActiva = true;
      estado.apagadaAutomaticamentePorTokens = false;
      await guardarEstado();
      await reaccionar(jid, msg, CONFIG.reacciones.correcto);
      log.ok('IA activada por el owner con .on');
      if (CONFIG.logsWhatsapp.avisarCambiosEstado) await enviarLogOwner('🟢 Nexus AI fue activado con .on ✅');
      return true;
    }

    if (limpio === desactivar) {
      estado.iaActiva = false;
      estado.apagadaAutomaticamentePorTokens = false;
      await guardarEstado();
      await reaccionar(jid, msg, CONFIG.reacciones.correcto);
      log.ok('IA desactivada por el owner con .off');
      if (CONFIG.logsWhatsapp.avisarCambiosEstado) await enviarLogOwner('🔴 Nexus AI fue desactivado con .off ✅');
      return true;
    }

    if (limpio === silenciar) {
      await agregarChatBlacklist(jid, { silenciadoPor: CONFIG.owner_id });
      await guardarEstadoChatFirebase(jid, { silenciado: true, silenciadoEn: Date.now() });
      await reaccionar(jid, msg, CONFIG.reacciones.mute);
      log.ok(`Chat silenciado por owner: ${jid}`);
      return true;
    }

    if (limpio === activarChat) {
      await quitarChatBlacklist(jid);
      await guardarEstadoChatFirebase(jid, { silenciado: false, desilenciadoEn: Date.now() });
      await reaccionar(jid, msg, CONFIG.reacciones.unmute);
      log.ok(`Chat reactivado por owner: ${jid}`);
      return true;
    }

    if (limpio === comandoEstado) {
      const proveedores = Object.entries(estado.proveedores || {})
        .map(([nombre, info]) => `${nombre}: ${info?.sinTokens ? 'sin tokens' : 'ok'}`)
        .join(' | ');
      const destinoEstado = msg.key.fromMe ? jidOwnerPrivado() : jid;
      await enviarTexto(
        destinoEstado,
        `🤖 Nexus: ${estado.iaActiva ? 'activo ✅' : 'apagado ❌'}\n` +
        `Auto tokens: ${estado.apagadaAutomaticamentePorTokens ? 'sí' : 'no'}\n` +
        `APIs: ${proveedores || 'sin datos'}\n` +
        `Última API: ${estado.estadisticas.ultimaApi || 'ninguna'}\n` +
        `Multimedia: ${CONFIG.generacionMedia?.activada ? 'activa 🎨' : 'apagada'} (${CONFIG.generacionMedia?.proveedorPrincipal || 'sin proveedor'})\n` +
        `TTS: ${CONFIG.tts.activado ? `activo 🔊 máx. ${CONFIG.tts.maxDuracionSegundos || 60}s` : 'apagado'}\n` +
        `Recordatorios: ${CONFIG.firebase.recordatorios?.activados ? 'activos ⏰' : 'apagados'}\n` +
        `Chats silenciados: ${(estado.blacklistDinamica || []).length}`
      );
      log.info('Estado enviado al owner con .status');
      return true;
    }
  } catch (error) {
    log.error('Error ejecutando comando:', error.message);
    await reaccionar(jid, msg, CONFIG.reacciones.fallo);
    return true;
  }

  return false;
}

function nombresReservadosDueno() {
  const dueno = CONFIG.dueno || {};
  return [
    dueno.nombrePrincipal,
    dueno.nombreParaMostrar,
    dueno.nombreCompleto,
    ...(dueno.nombresAlternativos || [])
  ].filter(Boolean);
}

function instruccionIdentidadRemitente({ nombreDetectado = '', tipoChat = '', participante = '' } = {}) {
  const reservados = nombresReservadosDueno().join(', ');
  const nombre = String(nombreDetectado || '').trim();
  const participanteTexto = String(participante || '').split('@')[0] || 'desconocido';

  return [
    'Regla crítica de identidad:',
    `Nombres reservados del dueño del WhatsApp: ${reservados || 'propietario'}.`,
    `Nombre detectado por WhatsApp para este chat/remitente: ${nombre || 'sin nombre detectado'}.`,
    `Tipo de chat: ${tipoChat || 'desconocido'}. Participante/JID visible: ${participanteTexto}.`,
    'Si el mensaje actual menciona el propietario o el nombre del dueño, eso NO significa que el remitente se llame así.',
    'No llames al usuario propietario salvo que WhatsApp lo haya dado como nombreDetectado exacto del remitente y no sea una mención al dueño.',
    'Si alguien solo escribe un nombre del dueño, interpreta que está llamando o mencionando al dueño; responde como Nexus, no como si ese fuera el nombre del usuario.'
  ].join('\n');
}

function construirPreguntaVisualActual({ contenido, descripcionTipo, nombreDetectado = '', tipoChat = '', participante = '' } = {}) {
  const pedidoActual = contenido?.texto || `Describe y comenta ${descripcionTipo} de forma natural.`;
  const origen = contenido?.citado ? 'El archivo visual viene de un mensaje citado/respondido por el usuario.' : 'El archivo visual viene en el mensaje actual.';

  return [
    'VISIÓN ESTRICTA - PRIORIDAD ABSOLUTA:',
    origen,
    `Archivo a analizar ahora: ${descripcionTipo}.`,
    `Pedido/caption actual del usuario: ${pedidoActual}`,
    instruccionIdentidadRemitente({ nombreDetectado, tipoChat, participante }),
    'Analiza SOLO este archivo visual actual/citado. No uses el último archivo guardado, ni memoria visual anterior, ni temas viejos.',
    'Prohibido mezclar con Porsche, pollitos, ganso, stickers, videos o imágenes anteriores, salvo que el usuario pida comparar explícitamente.',
    'Si el usuario escribió “describe esta imagen” o similar, describe el archivo adjunto/citado; no preguntes qué tema quiere abordar.',
    'Responde breve, natural y útil en español. Si no puedes ver el archivo con seguridad, dilo sin inventar.'
  ].join('\n');
}

async function construirEntradaIA(jid, textoUsuario = '', extra = '', opciones = {}) {
  const esSolicitudOwner = usuarioQuiereHablarConOwner(textoUsuario);
  const reglaDisponibilidad = esSolicitudOwner
    ? 'El mensaje actual sí pide hablar con propietario. Responde con la disponibilidad de propietario sin hacerte pasar por él.'
    : 'El mensaje actual NO pide hablar con propietario. No menciones que propietario no está disponible; responde normalmente al contenido del usuario.';

  const identidad = instruccionIdentidadRemitente(opciones);
  const extraFinal = [identidad, reglaDisponibilidad, extra].filter(Boolean).join('\n');
  const entradaMemoria = await construirEntradaConMemoria(jid, textoUsuario, extraFinal);
  const contextoWeb = await construirContextoWebSiHaceFalta(textoUsuario);
  if (!contextoWeb) return entradaMemoria;
  return `${entradaMemoria}

${contextoWeb}`;
}


async function responderTextoIAEnChat(jid, msg, textoUsuario, opciones = {}) {
  await marcarEscribiendo(jid);
  try {
    const entradaTexto = await construirEntradaIA(jid, textoUsuario, opciones.extra || '', opciones);
    const respuesta = await responderTextoConIA(entradaTexto);
    const mensaje = await enviarRespuestaConAudio(sock, jid, respuesta, textoUsuario, { quoted: opciones.quoted ? msg : null });

    if (opciones.editarSiConfig && CONFIG.mensajesEditables?.usarEdicion && mensaje?.key) {
      await editarMensajePropio(jid, mensaje, respuesta);
    }

    return respuesta;
  } finally {
    await pausarEscritura(jid);
  }
}

async function procesarPrefijoOwner(jid, msg, texto) {
  const detector = detectarPrefijoOwner(texto);
  if (!detector.llamado) return false;

  if (!esOwner(jid, msg)) return false;
  if (!estado.iaActiva) {
    await reaccionar(jid, msg, CONFIG.reacciones.fallo);
    return true;
  }

  const pregunta = CONFIG.prefijoOwner?.quitarPrefijoDelMensaje ? detector.textoSinPrefijo : texto;

  const tipoChat = esGrupoJid(jid) ? 'grupo' : 'privado';
  const nombreDetectado = await obtenerNombreDetectado(jid, msg);

  await registrarUsuario({ jid, tipo: tipoChat, nombre: nombreDetectado });
  await guardarEstadoChatFirebase(jid, datosEstadoConNombre(jid, { ultimaInteraccionOwner: Date.now() }, nombreDetectado));
  await guardarMensajeMemoria(jid, 'usuario', pregunta, { tipoEvento: 'prefijo_owner', fromMe: true });

  try {
    const respuesta = await responderTextoIAEnChat(jid, msg, pregunta, { quoted: CONFIG.prefijoOwner?.responderConReply !== false, nombreDetectado, tipoChat, participante: msg.key.participant || msg.participant || '' });
    await guardarMensajeMemoria(jid, 'nexus', respuesta, { tipoRespuesta: 'prefijo_owner' });
    await guardarEstadoChatFirebase(jid, { ultimoTema: respuesta.slice(0, 180), ultimaRespuesta: Date.now() });
    await guardarHistorial({ chat: jid, tipo: 'prefijo_owner', entrada: pregunta, salida: respuesta });
    return true;
  } catch (error) {
    log.error('Error respondiendo prefijo owner Nexus:', error.message);
    if (error.code !== ERROR_TOKENS_AGOTADOS && !estado.apagadaAutomaticamentePorTokens) {
      await enviarTexto(jid, CONFIG.mensajeErrorIA, msg);
    }
    return true;
  }
}

async function procesarMensaje(msg) {
  const jid = msg.key.remoteJid;
  if (!jid || !msg.message) return;

  const textoComandoRapido = obtenerTextoMensaje(msg.message);
  if (textoComandoRapido && (await manejarComando(jid, msg, textoComandoRapido))) return;

  // Prefijo privado del owner: funciona incluso cuando el mensaje viene del WhatsApp vinculado.
  if (textoComandoRapido && (await procesarPrefijoOwner(jid, msg, textoComandoRapido))) return;

  // Si no fue comando ni prefijo Nexus privado, ignorar mensajes propios para evitar bucles.
  if (msg.key.fromMe) return;

  if (await estaEnBlacklist(jid)) {
    log.info(`Chat ignorado por blacklist: ${jid}`);
    return;
  }

  await sumarEstadistica('recibidos');

  let contenido;
  try {
    contenido = await prepararContenidoUsuario(sock, msg);
  } catch (error) {
    await sumarEstadistica('errores');
    log.error('No pude leer el archivo/mensaje:', error.message);
    await enviarTexto(jid, '❌ No pude leer ese archivo o audio. Intenta enviarlo otra vez.', msg);
    return;
  }

  if (!contenido.texto && !['imagen', 'video', 'gif', 'sticker', 'audio', 'documento', 'archivo'].includes(contenido.tipo)) return;

  if (contenido.texto && (await manejarComando(jid, msg, contenido.texto))) return;

  const decisionPrefijo = debeResponderPorPrefijo(jid, contenido);
  if (!decisionPrefijo.responder) {
    log.info(`Mensaje ignorado en ${jid}: falta prefijo Nexus.`);
    return;
  }
  contenido.texto = decisionPrefijo.texto;

  const tipoChat = esGrupoJid(jid) ? 'grupo' : 'privado';
  const nombreDetectado = await obtenerNombreDetectado(jid, msg);

  await registrarUsuario({ jid, tipo: tipoChat, nombre: nombreDetectado });
  await guardarEstadoChatFirebase(jid, datosEstadoConNombre(jid, { ultimaInteraccion: Date.now() }, nombreDetectado));

  if (contenido.texto) {
    const recordatorio = await guardarRecordatorio(jid, contenido.texto);
    if (recordatorio) {
      await reaccionar(jid, msg, CONFIG.reacciones.recordatorio);
      await guardarMensajeMemoria(jid, 'usuario', contenido.texto, { tipoEvento: 'recordatorio_solicitado' });
      await guardarMensajeMemoria(jid, 'nexus', `Recordatorio guardado: ${recordatorio.texto}`, { tipoEvento: 'recordatorio_guardado' });
      await enviarTexto(jid, 'Listo, te lo recuerdo después ⏰', msg);
      return;
    }

    await aprenderDeMensaje(jid, contenido.texto);
  }

  if (!estado.iaActiva) {
    log.info('IA apagada; mensaje ignorado.');
    return;
  }

  try {
    await esperar(CONFIG.esperaAntesDeResponderMs);

    if (contenido.texto && usuarioQuiereHablarConOwner(contenido.texto)) {
      const respuestaAusencia = respuestaOwnerNoDisponible();
      await marcarEscribiendo(jid);
      await enviarTexto(jid, respuestaAusencia, msg);
      await pausarEscritura(jid);
      await guardarMensajeMemoria(jid, 'usuario', contenido.texto, { tipoEvento: 'solicitud_owner' });
      await guardarMensajeMemoria(jid, 'nexus', respuestaAusencia, { tipoRespuesta: 'owner_no_disponible' });
      await sumarEstadistica('respondidos');
      return;
    }

    if (contenido.texto && await manejarSolicitudMedia(sock, jid, msg, contenido.texto)) {
      await guardarMensajeMemoria(jid, 'usuario', contenido.texto, { tipoEvento: 'generacion_media' });
      await sumarEstadistica('respondidos');
      return;
    }

    if (contenido.texto && await manejarAccionEspecial(sock, jid, msg, contenido.texto)) {
      await guardarMensajeMemoria(jid, 'usuario', contenido.texto, { tipoEvento: 'accion_whatsapp' });
      await sumarEstadistica('respondidos');
      return;
    }

    if (CONFIG.avisosAusencia?.enviarAvisoInicialAutomatico && !estado.chatsConAvisoAusencia.includes(jid)) {
      await enviarTexto(jid, CONFIG.mensajeAusenciaInicial);
      estado.chatsConAvisoAusencia.push(jid);
      await guardarEstado();
      log.ok(`Aviso inicial de ausencia enviado a ${jid}`);
    }

    log.bot(`Procesando ${contenido.tipo} de ${jid}`);

    const entradaUsuario = contenido.texto || `[${contenido.tipo}]`;
    await guardarMensajeMemoria(jid, 'usuario', entradaUsuario, { tipoMensaje: contenido.tipo });

    let respuesta;
    await marcarEscribiendo(jid);

    if (['imagen', 'video', 'gif', 'sticker'].includes(contenido.tipo) && contenido.buffer) {
      const descripcionTipo = {
        imagen: 'una imagen',
        video: 'un video de WhatsApp',
        gif: 'un GIF de WhatsApp',
        sticker: 'un sticker de WhatsApp'
      }[contenido.tipo] || 'un contenido visual';

      const preguntaVisual = construirPreguntaVisualActual({
        contenido,
        descripcionTipo,
        nombreDetectado,
        tipoChat,
        participante: msg.key.participant || msg.participant || ''
      });

      if (contenido.tipo === 'imagen' || contenido.tipo === 'sticker') {
        respuesta = await responderImagenConIA({
          buffer: contenido.buffer,
          mimeType: contenido.mimeType,
          pregunta: preguntaVisual,
          tipo: contenido.tipo
        });
      } else {
        respuesta = await responderMultimediaConIA({
          buffer: contenido.buffer,
          mimeType: contenido.mimeType,
          pregunta: preguntaVisual,
          tipo: contenido.tipo
        });
      }

      await guardarArchivoMemoria(jid, contenido.tipo, respuesta, {
        mimeType: contenido.mimeType,
        animado: contenido.animado || false,
        demasiadoGrande: contenido.demasiadoGrande || false
      });
    } else if (['video', 'gif'].includes(contenido.tipo) && contenido.texto) {
      const entradaVideo = await construirEntradaIA(jid, contenido.texto, 'El mensaje actual fue un video que no pudo analizarse visualmente por tamaño/formato. No uses memoria visual anterior para inventar.', { nombreDetectado, tipoChat, participante: msg.key.participant || msg.participant || '' });
      respuesta = await responderTextoConIA(entradaVideo);
      await guardarArchivoMemoria(jid, contenido.tipo, respuesta, { demasiadoGrande: contenido.demasiadoGrande || false });
    } else if (contenido.tipo === 'documento' || contenido.tipo === 'archivo') {
      const entradaArchivo = await construirEntradaIA(jid, contenido.texto, 'El mensaje actual incluye un documento o archivo.', { nombreDetectado, tipoChat, participante: msg.key.participant || msg.participant || '' });
      respuesta = await responderArchivoConIA(entradaArchivo);
      await guardarArchivoMemoria(jid, contenido.tipo, respuesta);
    } else if (contenido.tipo === 'audio') {
      const entradaAudio = await construirEntradaIA(jid, contenido.texto, 'El mensaje actual fue un audio transcrito.', { nombreDetectado, tipoChat, participante: msg.key.participant || msg.participant || '' });
      respuesta = await responderTextoConIA(entradaAudio);
      await guardarArchivoMemoria(jid, 'audio', contenido.texto);
    } else {
      const entradaTexto = await construirEntradaIA(jid, contenido.texto, '', { nombreDetectado, tipoChat, participante: msg.key.participant || msg.participant || '' });
      respuesta = await responderTextoConIA(entradaTexto);
    }

    await enviarRespuestaConAudio(sock, jid, respuesta, contenido.texto, { quoted: msg });
    await pausarEscritura(jid);
    await guardarMensajeMemoria(jid, 'nexus', respuesta, { tipoRespuesta: contenido.tipo });
    await guardarEstadoChatFirebase(jid, { ultimoTema: respuesta.slice(0, 180), ultimaRespuesta: Date.now() });
    await sumarEstadistica('respondidos');
    await guardarHistorial({ chat: jid, tipo: contenido.tipo, entrada: contenido.texto || '[imagen]', salida: respuesta });
  } catch (error) {
    await pausarEscritura(jid);
    await sumarEstadistica('errores');
    log.error('Error respondiendo con IA:', error.message);

    if (error.code === ERROR_TOKENS_AGOTADOS || estado.apagadaAutomaticamentePorTokens) {
      log.warn('Mensaje no respondido porque Nexus se apagó automáticamente por tokens/cuota.');
      return;
    }

    await enviarTexto(jid, CONFIG.mensajeErrorIA, msg);
  }
}

export async function iniciarBotWhatsApp() {
  await fs.mkdir('sesion-whatsapp', { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState('sesion-whatsapp');
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    logger: Pino({ level: 'silent' }),
    browser: ['Nexus AI', 'Chrome', '1.0.0']
  });

  registrarSockParaLogs(sock);

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      log.info('Escanea este QR con WhatsApp:');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'open') {
      log.ok('WhatsApp conectado correctamente.');
      if (CONFIG.logsWhatsapp.avisarConexion) {
        enviarLogOwner('🟢 Nexus conectado correctamente a WhatsApp ✅').catch(() => {});
      }
      iniciarLogsPeriodicos();
      iniciarMonitorRecordatorios(sock);
    }

    if (connection === 'close') {
      const codigo = new Boom(lastDisconnect?.error)?.output?.statusCode;
      const reconectar = codigo !== DisconnectReason.loggedOut;
      log.warn(`WhatsApp desconectado. Código: ${codigo}. Reconectar: ${reconectar}`);
      if (reconectar) iniciarBotWhatsApp();
      else log.error('Sesión cerrada. Borra sesion-whatsapp y vuelve a escanear QR.');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) await procesarMensaje(msg);
  });
}
