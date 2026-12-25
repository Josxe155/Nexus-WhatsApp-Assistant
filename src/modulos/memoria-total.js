// =====================================================
// MEMORIA TOTAL DE NEXUS
// =====================================================
// Guarda y recupera contexto amplio usando Firebase:
// - Realtime Database queda reservado SOLO para la blacklist dinámica.
// - Firestore guarda usuarios, conversaciones, mensajes recientes,
//   últimos archivos, resúmenes, recordatorios y memorias importantes.
// - Así ya no se crea ni se usa el nodo de chats en Realtime Database.
// =====================================================

import { CONFIG } from '../configuracion.js';
import { firestore, firebaseActivo, claveSegura } from './firebase.js';
import { log } from './consola.js';
import { instruccionCambioTema } from './contexto-tematico.js';

function ahora() {
  return Date.now();
}

function recortar(texto = '', max = 1200) {
  const limpio = String(texto || '').replace(/\s+/g, ' ').trim();
  return limpio.length > max ? `${limpio.slice(0, max)}...` : limpio;
}

function ordenarPorTimestamp(lista = []) {
  return [...lista].sort((a, b) => (a?.timestamp || 0) - (b?.timestamp || 0));
}

function mensajesRecientesValidos(valor) {
  if (!Array.isArray(valor)) return [];
  return valor
    .filter((item) => item && typeof item === 'object' && item.texto)
    .map((item) => ({
      ...item,
      timestamp: Number(item.timestamp || 0)
    }));
}

export function idChat(jid = '') {
  return claveSegura(jid);
}

export function idUsuarioDesdeJid(jid = '') {
  const base = String(jid).split('@')[0];
  return claveSegura(base || jid);
}

function numeroDesdeJid(jid = '') {
  return String(jid).split('@')[0].replace(/\D/g, '');
}

function refConversacion(chatId) {
  return firestore().collection('conversaciones').doc(chatId);
}

export async function registrarUsuario({ jid, nombre = '', tipo = 'chat' } = {}) {
  if (!firebaseActivo() || !CONFIG.firebase.memoria?.guardarUsuarios) return;

  try {
    const userId = idUsuarioDesdeJid(jid);
    const ref = firestore().collection('usuarios').doc(userId);
    const snap = await ref.get();

    await ref.set({
      jid,
      numero: numeroDesdeJid(jid),
      nombreDetectado: nombre || snap.data()?.nombreDetectado || '',
      tipo,
      primeraInteraccion: snap.exists ? snap.data()?.primeraInteraccion : ahora(),
      ultimaInteraccion: ahora(),
      actualizado: ahora()
    }, { merge: true });
  } catch (error) {
    log.warn(`No se pudo registrar usuario en Firebase: ${error.message}`);
  }
}

export async function guardarEstadoChatFirebase(jid, datos = {}) {
  if (!firebaseActivo() || !CONFIG.firebase.memoria?.guardarConversaciones) return;

  try {
    const chatId = idChat(jid);
    await refConversacion(chatId).set({
      ...datos,
      jid,
      actualizado: ahora()
    }, { merge: true });
  } catch (error) {
    log.warn(`No se pudo guardar estado del chat en Firestore: ${error.message}`);
  }
}

export async function guardarMensajeMemoria(jid, rol, texto, extra = {}) {
  if (!firebaseActivo() || !CONFIG.firebase.memoria?.activada) return;

  try {
    const chatId = idChat(jid);
    const textoCorto = recortar(texto, 1400);
    const timestamp = ahora();
    const item = {
      rol, // usuario | nexus | sistema
      texto: textoCorto,
      timestamp,
      ...extra
    };

    const ref = refConversacion(chatId);
    const snap = await ref.get();
    const max = CONFIG.firebase.memoria.maxMensajesRecientes || 14;
    const anteriores = mensajesRecientesValidos(snap.data()?.mensajesRecientes);
    const mensajesRecientes = ordenarPorTimestamp([...anteriores, item]).slice(-max);

    await ref.set({
      jid,
      ultimaInteraccion: timestamp,
      ultimoMensaje: textoCorto,
      mensajesRecientes,
      actualizado: timestamp
    }, { merge: true });
  } catch (error) {
    log.warn(`No se pudo guardar mensaje en memoria: ${error.message}`);
  }
}

export async function guardarArchivoMemoria(jid, tipo, descripcion, extra = {}) {
  if (!firebaseActivo() || !CONFIG.firebase.memoria?.guardarArchivos) return;

  try {
    const chatId = idChat(jid);
    const descripcionCorta = recortar(descripcion, 1800);
    const timestamp = ahora();
    const archivo = {
      tipo,
      descripcion: descripcionCorta,
      timestamp,
      ...extra
    };

    await refConversacion(chatId).set({
      jid,
      ultimoArchivo: archivo,
      ultimoTema: descripcionCorta.slice(0, 180),
      actualizado: timestamp
    }, { merge: true });

    await firestore().collection('memorias').add({
      chatId,
      jid,
      tipo: 'archivo',
      subtipo: tipo,
      contenido: descripcionCorta,
      importancia: 3,
      creadoEn: timestamp,
      actualizado: timestamp
    });

    await guardarMensajeMemoria(jid, 'sistema', `Último archivo (${tipo}): ${descripcionCorta}`, { tipoEvento: 'archivo' });
    log.info(`Memoria de archivo guardada: ${tipo}`);
  } catch (error) {
    log.warn(`No se pudo guardar archivo en memoria: ${error.message}`);
  }
}

export async function guardarMemoriaImportante(jid, tipo, contenido, importancia = 2) {
  if (!firebaseActivo()) return;

  try {
    const chatId = idChat(jid);
    const timestamp = ahora();

    await firestore().collection('memorias').add({
      chatId,
      jid,
      tipo,
      contenido: recortar(contenido, 1600),
      importancia,
      creadoEn: timestamp,
      actualizado: timestamp
    });
  } catch (error) {
    log.warn(`No se pudo guardar memoria importante: ${error.message}`);
  }
}

function posibleDatoImportante(texto = '') {
  const t = String(texto).toLowerCase();
  return [
    'me gusta', 'no me gusta', 'prefiero', 'mi nombre', 'me llamo', 'recuerda',
    'soy ', 'vivo en', 'estudio', 'trabajo', 'cumpleaños', 'mi cumpleaños'
  ].some((p) => t.includes(p));
}

export async function aprenderDeMensaje(jid, textoUsuario = '') {
  if (!firebaseActivo() || !CONFIG.firebase.memoria?.guardarPreferencias) return;
  const texto = String(textoUsuario || '').trim();
  if (!texto || texto.length < 8 || !posibleDatoImportante(texto)) return;

  await guardarMemoriaImportante(jid, 'dato_usuario', texto, 4);
}

export async function obtenerContextoMemoria(jid) {
  if (!firebaseActivo() || !CONFIG.firebase.memoria?.activada) return '';

  try {
    const chatId = idChat(jid);

    const [conversacionSnap, memoriasSnap] = await Promise.all([
      refConversacion(chatId).get(),
      firestore().collection('memorias')
        .where('chatId', '==', chatId)
        .orderBy('creadoEn', 'desc')
        .limit(8)
        .get()
    ]);

    const conversacion = conversacionSnap.exists ? conversacionSnap.data() : null;
    const mensajes = ordenarPorTimestamp(mensajesRecientesValidos(conversacion?.mensajesRecientes));
    const ultimoArchivo = conversacion?.ultimoArchivo || null;
    const memorias = memoriasSnap.docs.map((doc) => doc.data());

    let contexto = '';

    if (conversacion?.resumenGeneral) {
      contexto += `Resumen general de la conversación:\n${conversacion.resumenGeneral}\n\n`;
    }

    if (conversacion?.ultimoTema) {
      contexto += `Último tema conocido: ${conversacion.ultimoTema}\n\n`;
    }

    if (ultimoArchivo?.descripcion) {
      contexto += `Último archivo/imagen/audio/documento de este chat:\n`;
      contexto += `Tipo: ${ultimoArchivo.tipo}\n`;
      contexto += `Descripción: ${ultimoArchivo.descripcion}\n\n`;
    }

    if (memorias.length) {
      contexto += 'Memorias importantes guardadas:\n';
      for (const memoria of memorias) {
        contexto += `- [${memoria.tipo || 'memoria'}] ${memoria.contenido}\n`;
      }
      contexto += '\n';
    }

    if (mensajes.length) {
      contexto += 'Mensajes recientes del chat:\n';
      for (const msg of mensajes) {
        const rol = msg.rol === 'nexus' ? 'Nexus' : msg.rol === 'usuario' ? 'Usuario' : 'Sistema';
        contexto += `${rol}: ${msg.texto}\n`;
      }
    }

    contexto = contexto.trim();
    const max = CONFIG.firebase.memoria.maxCaracteresContexto || 3500;
    if (contexto.length > max) contexto = contexto.slice(-max);
    return contexto;
  } catch (error) {
    log.warn(`No se pudo cargar contexto de memoria: ${error.message}`);
    return '';
  }
}

export async function construirEntradaConMemoria(jid, textoUsuario = '', extra = '') {
  const contexto = await obtenerContextoMemoria(jid);
  if (!contexto) {
    return [
      'Prioridad absoluta: responde al mensaje actual del usuario. No hagas preguntas innecesarias.',
      extra ? `Información adicional del mensaje actual:\n${extra}` : '',
      `Mensaje actual del usuario:\n${textoUsuario || '[mensaje sin texto]'}`
    ].filter(Boolean).join('\n\n');
  }

  const avisoCambioTema = CONFIG.contexto?.detectarCambioTema
    ? instruccionCambioTema({ textoActual: textoUsuario, contextoPrevio: contexto })
    : '';

  return (
    `Contexto de memoria de este chat. Úsalo para seguir el hilo, pero no lo repitas literalmente. ` +
    `El mensaje actual siempre tiene prioridad sobre el contexto anterior:\n` +
    `${contexto}\n\n` +
    `${avisoCambioTema ? `Regla especial de contexto:\n${avisoCambioTema}\n\n` : ''}` +
    `${extra ? `Información adicional del mensaje actual:\n${extra}\n\n` : ''}` +
    `Mensaje actual del usuario:\n${textoUsuario || '[mensaje sin texto]'}`
  );
}


export async function actualizarResumenConversacion(jid, resumen) {
  if (!firebaseActivo() || !CONFIG.firebase.memoria?.guardarResumenFirestore) return;

  try {
    const chatId = idChat(jid);
    await refConversacion(chatId).set({
      jid,
      resumenGeneral: recortar(resumen, CONFIG.firebase.memoria.maxCaracteresResumen || 3500),
      actualizado: ahora()
    }, { merge: true });
  } catch (error) {
    log.warn(`No se pudo actualizar resumen de conversación: ${error.message}`);
  }
}
