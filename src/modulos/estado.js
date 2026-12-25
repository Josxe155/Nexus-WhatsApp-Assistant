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
      ...(guardado?.estadisticas || {}),
      ultimaApi: /^(?:groq|gemini|openrouter|vision-fallo)-/.test(guardado?.estadisticas?.ultimaApi || '') ? guardado.estadisticas.ultimaApi : null
    }
  };
}

async function leerEstado() {
  try {
    const raw = await fs.readFile(archivoEstado, 'utf8');
    const parsed=JSON.parse(raw);
    const merged=mezclarEstado(estadoBase,parsed);
    if(Object.keys(parsed.proveedores||{}).some(p=>!Object.hasOwn(proveedoresBase,p))||parsed.estadisticas?.ultimaApi!==merged.estadisticas.ultimaApi){
      try{const temp=archivoEstado+'.tmp';await fs.writeFile(temp,JSON.stringify(merged,null,2),{mode:0o600});await fs.rename(temp,archivoEstado);}catch{}
    }
    return merged;
  } catch {
    try { await fs.mkdir(path.dirname(archivoEstado), { recursive: true });
      await fs.writeFile(archivoEstado, JSON.stringify(estadoBase, null, 2), {mode:0o600});
    }catch{}
    return structuredClone(estadoBase);
  }
}

export const estado = await leerEstado();

let colaEstado = Promise.resolve();
export async function guardarEstado() {
  const snapshot=JSON.stringify(estado,null,2);
  const guardar=colaEstado.catch(()=>{}).then(async()=>{
    await fs.mkdir(path.dirname(archivoEstado), {recursive:true});
    const temporal=archivoEstado+'.tmp';
    await fs.writeFile(temporal,snapshot,{mode:0o600});
    await fs.rename(temporal,archivoEstado);
  });
  colaEstado=guardar;
  return guardar;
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
