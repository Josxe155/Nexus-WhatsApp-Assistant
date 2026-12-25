// =====================================================
// ESTADO INTERNO DE NEXUS
// =====================================================
// Guarda si la IA está activa, chats avisados, estadísticas,
// historial y estado de tokens/cuota por proveedor.
// =====================================================

import fs from 'node:fs/promises';
import path from 'node:path';
import { CONFIG } from '../configuracion.js';

const archivoEstado = path.resolve('src/data/estado.json');

const proveedoresBase = {
  groq: { disponible: true, sinTokens: false, ultimoError: null, revisadoEn: null },
  pollinations: { disponible: true, sinTokens: false, ultimoError: null, revisadoEn: null },
  openrouter: { disponible: true, sinTokens: false, ultimoError: null, revisadoEn: null }
};

const estadoBase = {
  iaActiva: CONFIG.iaActivaAlIniciar,
  apagadaAutomaticamentePorTokens: false,
  chatsConAvisoAusencia: [],
  blacklistDinamica: [],
  proveedores: proveedoresBase,
  estadisticas: {
    recibidos: 0,
    respondidos: 0,
    errores: 0,
    apagadosPorTokens: 0,
    reactivacionesPorTokens: 0,
    ultimaApi: null,
    iniciadoEn: new Date().toISOString(),
    ultimoMensajeEn: null
  },
  historial: []
};

function mezclarEstado(base, guardado) {
  return {
    ...base,
    ...guardado,
    blacklistDinamica: Array.isArray(guardado?.blacklistDinamica) ? guardado.blacklistDinamica : [],
    proveedores: Object.fromEntries(
      Object.entries({
        ...proveedoresBase,
        ...(guardado?.proveedores || {})
      }).filter(([nombre]) => Object.hasOwn(proveedoresBase, nombre))
    ),
    estadisticas: {
      ...base.estadisticas,
      ...(guardado?.estadisticas || {})
    }
  };
}

async function leerEstado() {
  try {
    const raw = await fs.readFile(archivoEstado, 'utf8');
    return mezclarEstado(estadoBase, JSON.parse(raw));
  } catch {
    await fs.mkdir(path.dirname(archivoEstado), { recursive: true });
    await fs.writeFile(archivoEstado, JSON.stringify(estadoBase, null, 2));
    return structuredClone(estadoBase);
  }
}

export const estado = await leerEstado();

export async function guardarEstado() {
  await fs.mkdir(path.dirname(archivoEstado), { recursive: true });
  await fs.writeFile(archivoEstado, JSON.stringify(estado, null, 2));
}

export async function sumarEstadistica(nombre) {
  estado.estadisticas[nombre] = (estado.estadisticas[nombre] || 0) + 1;
  estado.estadisticas.ultimoMensajeEn = new Date().toISOString();
  await guardarEstado();
}

export async function guardarHistorial(item) {
  estado.historial.unshift({ fecha: new Date().toISOString(), ...item });
  estado.historial = estado.historial.slice(0, CONFIG.guardarUltimosChats);
  await guardarEstado();
}
