// =====================================================
// FIREBASE: CONEXIÓN GENERAL
// =====================================================
// Inicializa Firebase Admin para usar:
// - Realtime Database: solo blacklist dinámica.
// - Firestore: memoria larga, conversaciones, usuarios y recordatorios.
// Si faltan credenciales, Nexus NO se cae; solo trabaja sin Firebase.
// =====================================================

import { initializeApp, cert } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { getFirestore } from 'firebase-admin/firestore';
import { CONFIG } from '../configuracion.js';
import { log } from './consola.js';

let app = null;
let dbRealtime = null;
let dbFirestore = null;
let firebaseDisponible = false;
let intentoIniciado = false;

function tienePlaceholder(valor = '') {
  return !valor || String(valor).includes('PEGA_AQUI');
}

export function firebaseActivo() {
  return Boolean(CONFIG.firebase?.activado && firebaseDisponible);
}

export function iniciarFirebase() {
  if (!CONFIG.firebase?.activado) {
    log.info('Firebase desactivado en configuración.');
    return false;
  }

  if (app && firebaseDisponible) return true;
  if (intentoIniciado && !firebaseDisponible) return false;
  intentoIniciado = true;

  try {
    const serviceAccountConfig = CONFIG.firebase.serviceAccount || {};

    if (
      tienePlaceholder(serviceAccountConfig.private_key) ||
      tienePlaceholder(serviceAccountConfig.client_email) ||
      tienePlaceholder(serviceAccountConfig.private_key_id)
    ) {
      log.warn('Firebase está activado, pero faltan datos reales de serviceAccount. Memoria Firebase deshabilitada hasta configurar credenciales.');
      return false;
    }

    const serviceAccount = {
      ...serviceAccountConfig,
      private_key: String(serviceAccountConfig.private_key).replace(/\\n/g, '\n')
    };

    app = initializeApp({
      credential: cert(serviceAccount),
      databaseURL: CONFIG.firebase.databaseURL || CONFIG.firebase.webConfig?.databaseURL
    });

    dbRealtime = getDatabase(app);
    dbFirestore = getFirestore(app);
    firebaseDisponible = true;

    log.ok('Firebase conectado correctamente. Firestore activo y Realtime Database reservado para blacklist.');
    return true;
  } catch (error) {
    firebaseDisponible = false;
    log.warn(`Firebase no pudo iniciar. Nexus seguirá sin memoria Firebase: ${error.message}`);
    return false;
  }
}

export function realtime() {
  if (!firebaseDisponible) iniciarFirebase();
  return dbRealtime;
}

export function firestore() {
  if (!firebaseDisponible) iniciarFirebase();
  return dbFirestore;
}

// Firebase Realtime Database y Firestore no aceptan '.', '#', '$', '[', ']' ni '/' en claves.
export function claveSegura(valor = '') {
  return String(valor)
    .replace(/[@.#[\]$/]/g, '_')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 180);
}

export function jidOwnerPrivado() {
  return `${CONFIG.owner_id}@s.whatsapp.net`;
}
