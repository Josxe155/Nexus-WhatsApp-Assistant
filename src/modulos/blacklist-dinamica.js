// =====================================================
// BLACKLIST DINÁMICA
// =====================================================
// Guarda .mute/.unmute en Firebase y también mantiene respaldo local
// en src/data/estado.json para que Nexus no pierda el estado si Firebase falla.
// =====================================================

import { realtime, firebaseActivo, claveSegura } from './firebase.js';
import { estado, guardarEstado } from './estado.js';
import { log } from './consola.js';

function ahora() {
  return Date.now();
}

function asegurarListaLocal() {
  if (!Array.isArray(estado.blacklistDinamica)) estado.blacklistDinamica = [];
  return estado.blacklistDinamica;
}

function idChat(jid = '') {
  return claveSegura(jid);
}

export async function agregarChatBlacklist(jid, extra = {}) {
  const lista = asegurarListaLocal();
  if (!lista.includes(jid)) {
    lista.push(jid);
    await guardarEstado();
  }

  if (firebaseActivo()) {
    try {
      await realtime().ref(`nexus/blacklist/chats/${idChat(jid)}`).set({
        jid,
        activo: true,
        creadoEn: ahora(),
        actualizado: ahora(),
        ...extra
      });
    } catch (error) {
      log.warn(`No se pudo guardar blacklist dinámica en Firebase: ${error.message}`);
    }
  }
}

export async function quitarChatBlacklist(jid) {
  const lista = asegurarListaLocal();
  const nuevaLista = lista.filter((item) => item !== jid);
  if (nuevaLista.length !== lista.length) {
    estado.blacklistDinamica = nuevaLista;
    await guardarEstado();
  }

  if (firebaseActivo()) {
    try {
      await realtime().ref(`nexus/blacklist/chats/${idChat(jid)}`).update({
        jid,
        activo: false,
        actualizado: ahora(),
        desactivadoEn: ahora()
      });
    } catch (error) {
      log.warn(`No se pudo quitar blacklist dinámica en Firebase: ${error.message}`);
    }
  }
}

export async function chatEstaSilenciado(jid) {
  const lista = asegurarListaLocal();
  if (lista.includes(jid)) return true;

  if (!firebaseActivo()) return false;

  try {
    const snap = await realtime().ref(`nexus/blacklist/chats/${idChat(jid)}`).once('value');
    return snap.val()?.activo === true;
  } catch (error) {
    log.warn(`No se pudo consultar blacklist dinámica en Firebase: ${error.message}`);
    return false;
  }
}
