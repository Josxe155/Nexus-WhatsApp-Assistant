// =====================================================
// RECORDATORIOS NEXUS
// =====================================================
// Soporta Firebase y respaldo local.
// Formatos principales:
// - .recordatorio comprar pan | 18:30
// - .recordatorio estudiar redes | 30m
// - .recordatorio llamar a mamá | mañana 5pm
// - recuérdame tomar agua en 10 minutos
// - recuérdame entregar tarea mañana a las 7:30
// =====================================================

import fs from 'node:fs/promises';
import path from 'node:path';
import { CONFIG } from '../configuracion.js';
import { firestore, firebaseActivo, jidOwnerPrivado } from './firebase.js';
import { log } from './consola.js';

let monitorActivo = false;
const archivoLocal = path.resolve('src/data/recordatorios-locales.json');

function ahora() {
  return Date.now();
}

function limpiar(texto = '') {
  return String(texto || '').replace(/\s+/g, ' ').trim();
}

function normalizar(texto = '') {
  return limpiar(texto).toLowerCase();
}

function crearIdLocal() {
  return `local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function leerLocales() {
  try {
    const raw = await fs.readFile(archivoLocal, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch {
    await fs.mkdir(path.dirname(archivoLocal), { recursive: true });
    await fs.writeFile(archivoLocal, '[]');
    return [];
  }
}

async function guardarLocales(lista = []) {
  await fs.mkdir(path.dirname(archivoLocal), { recursive: true });
  await fs.writeFile(archivoLocal, JSON.stringify(lista, null, 2));
}

function siguienteHora(hora, minuto = 0) {
  const fecha = new Date();
  fecha.setSeconds(0, 0);
  fecha.setHours(hora, minuto, 0, 0);
  if (fecha.getTime() <= ahora()) fecha.setDate(fecha.getDate() + 1);
  return fecha.getTime();
}

function mananaALas(hora, minuto = 0) {
  const fecha = new Date();
  fecha.setDate(fecha.getDate() + 1);
  fecha.setSeconds(0, 0);
  fecha.setHours(hora, minuto, 0, 0);
  return fecha.getTime();
}

function fechaAbsoluta(fechaTexto = '', horaTexto = '') {
  const fechaMatch = limpiar(fechaTexto).match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})|(?:\b(\d{1,2})[-/](\d{1,2})(?:[-/](\d{4}))?\b)/);
  if (!fechaMatch) return null;

  let anio, mes, dia;
  if (fechaMatch[1]) {
    anio = Number(fechaMatch[1]);
    mes = Number(fechaMatch[2]);
    dia = Number(fechaMatch[3]);
  } else {
    dia = Number(fechaMatch[4]);
    mes = Number(fechaMatch[5]);
    anio = Number(fechaMatch[6] || new Date().getFullYear());
  }

  const hora = parseHora(horaTexto || fechaTexto) || { hora: 9, minuto: 0 };
  const fecha = new Date(anio, mes - 1, dia, hora.hora, hora.minuto, 0, 0);
  if (Number.isNaN(fecha.getTime())) return null;
  return fecha.getTime();
}

function parseHora(textoHora = '') {
  const texto = String(textoHora || '').toLowerCase();
  const m = texto.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!m) return null;

  let hora = Number(m[1]);
  const minuto = Number(m[2] || 0);
  const ampm = m[3] || '';

  if (ampm === 'pm' && hora < 12) hora += 12;
  if (ampm === 'am' && hora === 12) hora = 0;
  if (hora < 0 || hora > 23 || minuto < 0 || minuto > 59) return null;
  return { hora, minuto };
}

function parseDuracion(texto = '') {
  const t = normalizar(texto);
  const m = t.match(/(?:en\s*)?(\d+)\s*(segundos?|segs?|s|minutos?|mins?|m|horas?|hrs?|h|dias?|d[ií]as?|d)\b/i);
  if (!m) return null;

  const n = Number(m[1]);
  const unidad = m[2].toLowerCase();
  if (!Number.isFinite(n) || n <= 0) return null;

  if (/^s|seg/.test(unidad)) return ahora() + n * 1000;
  if (/^m|min/.test(unidad)) return ahora() + n * 60 * 1000;
  if (/^h|hr|hora/.test(unidad)) return ahora() + n * 60 * 60 * 1000;
  if (/^d|dia|día/.test(unidad)) return ahora() + n * 24 * 60 * 60 * 1000;
  return null;
}

function parseFechaFlexible(tiempo = '') {
  const t = normalizar(tiempo);
  if (!t) return null;

  const duracion = parseDuracion(t);
  if (duracion) return duracion;

  if (t.includes('mañana') || t.includes('manana')) {
    const hora = parseHora(t) || { hora: 9, minuto: 0 };
    return mananaALas(hora.hora, hora.minuto);
  }

  const absoluta = fechaAbsoluta(t);
  if (absoluta) return absoluta;

  const hora = parseHora(t);
  if (hora) return siguienteHora(hora.hora, hora.minuto);

  return null;
}

function extraerCampo(texto = '', nombres = []) {
  const lineas = String(texto || '').split(/\n|;/g);
  for (const linea of lineas) {
    for (const nombre of nombres) {
      const re = new RegExp(`^\\s*${nombre}\\s*:\\s*(.+)$`, 'i');
      const m = linea.match(re);
      if (m) return limpiar(m[1]);
    }
  }
  return '';
}

function parseComandoRecordatorio(contenido = '') {
  const limpio = limpiar(contenido);
  if (!limpio) return null;

  // Formato por campos: .recordatorio texto: estudiar; hora: 18:30
  const textoCampo = extraerCampo(contenido, ['texto', 'recordatorio', 'mensaje']);
  const horaCampo = extraerCampo(contenido, ['hora', 'tiempo', 'cuando', 'cuándo', 'fecha']);
  if (textoCampo && horaCampo) {
    const fecha = parseFechaFlexible(horaCampo);
    if (fecha) return { texto: textoCampo, fecha, tipo: 'comando_campos' };
  }

  // Formato recomendado: .recordatorio estudiar | 18:30
  const partes = contenido.split('|').map(limpiar).filter(Boolean);
  if (partes.length >= 2) {
    const texto = partes[0];
    const tiempo = partes.slice(1).join(' ');
    const fecha = parseFechaFlexible(tiempo);
    if (fecha) return { texto, fecha, tipo: 'comando_pipe' };
  }

  // Formato compacto: .recordatorio estudiar en 30m / a las 18:00 / mañana 5pm
  let m = limpio.match(/^(.+?)\s+en\s+(\d+\s*(?:segundos?|segs?|s|minutos?|mins?|m|horas?|hrs?|h|dias?|d[ií]as?|d))$/i);
  if (m) {
    const fecha = parseDuracion(`en ${m[2]}`);
    if (fecha) return { texto: limpiar(m[1]), fecha, tipo: 'comando_duracion' };
  }

  m = limpio.match(/^(.+?)\s+(?:mañana|manana)\s*(?:a\s+las|a la|a)?\s*(.*)$/i);
  if (m) {
    const fecha = parseFechaFlexible(`mañana ${m[2] || '9:00'}`);
    if (fecha) return { texto: limpiar(m[1]), fecha, tipo: 'comando_manana' };
  }

  m = limpio.match(/^(.+?)\s+(?:a\s+las|a la|a)\s+(.+)$/i);
  if (m) {
    const fecha = parseFechaFlexible(m[2]);
    if (fecha) return { texto: limpiar(m[1]), fecha, tipo: 'comando_hora' };
  }

  return null;
}

export function ayudaRecordatorio() {
  const comando = CONFIG.comandos?.recordatorio || '.recordatorio';
  return (
    '⏰ *Crear recordatorio*\n\n' +
    `Usa este formato:\n${comando} texto del recordatorio | hora o tiempo\n\n` +
    '*Ejemplos:*\n' +
    `• ${comando} estudiar redes | 30m\n` +
    `• ${comando} comprar pan | 18:30\n` +
    `• ${comando} llamar a mamá | mañana 5pm\n` +
    `• ${comando} entregar tarea | 2026-06-22 07:30\n\n` +
    'También entiendo frases como: “recuérdame tomar agua en 10 minutos”. ✅'
  );
}

export function detectarRecordatorio(texto = '') {
  const original = String(texto || '').trim();
  const t = normalizar(original);
  const comandoRecordatorio = CONFIG.comandos?.recordatorio || '.recordatorio';

  if (t === comandoRecordatorio) {
    return { necesitaAyuda: true, tipo: 'comando_vacio' };
  }

  if (t.startsWith(`${comandoRecordatorio} `)) {
    const contenido = original.slice(comandoRecordatorio.length).trim();
    const comando = parseComandoRecordatorio(contenido);
    if (comando) return comando;
    return { necesitaAyuda: true, tipo: 'comando_formato_invalido' };
  }

  const inicio = '(?:recu[eé]rdame|recordame|recuerdame|acu[eé]rdame)';

  let m = original.match(new RegExp(`${inicio}\\s+(.+?)\\s+en\\s+(\\d+\\s*(?:segundos?|segs?|s|minutos?|mins?|m|horas?|hrs?|h|dias?|d[ií]as?|d))`, 'i'));
  if (m) {
    const fecha = parseDuracion(`en ${m[2]}`);
    if (fecha) return { texto: limpiar(m[1]), fecha, tipo: 'natural_duracion' };
  }

  m = original.match(new RegExp(`${inicio}\\s+(.+?)\\s+(?:mañana|manana)\\s*(?:a\\s+las|a la|a)?\\s*(.*)$`, 'i'));
  if (m) {
    const fecha = parseFechaFlexible(`mañana ${m[2] || '9:00'}`);
    if (fecha) return { texto: limpiar(m[1]), fecha, tipo: 'natural_manana' };
  }

  m = original.match(new RegExp(`${inicio}\\s+(.+?)\\s+(?:a\\s+las|a la|a)\\s+(.+)$`, 'i'));
  if (m) {
    const fecha = parseFechaFlexible(m[2]);
    if (fecha) return { texto: limpiar(m[1]), fecha, tipo: 'natural_hora' };
  }

  return null;
}

function formatearFecha(ts) {
  return new Intl.DateTimeFormat('es-EC', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Guayaquil'
  }).format(new Date(ts));
}

function destinoRecordatorio(jid) {
  return CONFIG.firebase.recordatorios?.enviarAlOwner ? jidOwnerPrivado() : jid;
}

async function guardarRecordatorioLocal(jid, recordatorio) {
  const lista = await leerLocales();
  const item = {
    id: crearIdLocal(),
    creadoPor: jid,
    chatOrigen: jid,
    enviarA: destinoRecordatorio(jid),
    texto: recordatorio.texto,
    fecha: recordatorio.fecha,
    tipo: recordatorio.tipo || 'local',
    estado: 'pendiente',
    enviado: false,
    creado: ahora(),
    actualizado: ahora()
  };
  lista.push(item);
  await guardarLocales(lista);
  log.ok(`Recordatorio local guardado: ${item.id}`);
  return item;
}

export async function guardarRecordatorio(jid, textoUsuario) {
  if (!CONFIG.firebase.recordatorios?.activados) return null;

  const recordatorio = detectarRecordatorio(textoUsuario);
  if (!recordatorio) return null;
  if (recordatorio.necesitaAyuda) return recordatorio;

  try {
    if (firebaseActivo()) {
      const enviarA = destinoRecordatorio(jid);
      const doc = await firestore().collection('recordatorios').add({
        creadoPor: jid,
        chatOrigen: jid,
        enviarA,
        texto: recordatorio.texto,
        fecha: recordatorio.fecha,
        tipo: recordatorio.tipo || 'natural',
        estado: 'pendiente',
        enviado: false,
        creado: ahora(),
        actualizado: ahora()
      });

      log.ok(`Recordatorio guardado en Firebase: ${doc.id}`);
      return { id: doc.id, ...recordatorio, fuente: 'firebase', fechaTexto: formatearFecha(recordatorio.fecha) };
    }

    if (CONFIG.firebase.recordatorios?.usarRespaldoLocal !== false) {
      const local = await guardarRecordatorioLocal(jid, recordatorio);
      return { ...local, ...recordatorio, fuente: 'local', fechaTexto: formatearFecha(recordatorio.fecha) };
    }
  } catch (error) {
    log.warn(`No se pudo guardar recordatorio en Firebase: ${error.message}`);
    if (CONFIG.firebase.recordatorios?.usarRespaldoLocal !== false) {
      const local = await guardarRecordatorioLocal(jid, recordatorio);
      return { ...local, ...recordatorio, fuente: 'local', fechaTexto: formatearFecha(recordatorio.fecha) };
    }
  }

  return null;
}

async function revisarFirebase(sock) {
  if (!firebaseActivo()) return;

  const snap = await firestore()
    .collection('recordatorios')
    .where('enviado', '==', false)
    .where('fecha', '<=', ahora())
    .limit(10)
    .get();

  if (snap.empty) return;

  for (const doc of snap.docs) {
    const data = doc.data();
    await sock.sendMessage(data.enviarA, {
      text: `⏰ *Recordatorio*\n\n${data.texto}`
    });
    await doc.ref.update({ enviado: true, estado: 'enviado', enviadoEn: ahora(), actualizado: ahora() });
    log.ok(`Recordatorio Firebase enviado: ${doc.id}`);
  }
}

async function revisarLocales(sock) {
  if (CONFIG.firebase.recordatorios?.usarRespaldoLocal === false) return;

  const lista = await leerLocales();
  const pendientes = lista.filter((item) => !item.enviado && Number(item.fecha) <= ahora()).slice(0, 10);
  if (!pendientes.length) return;

  const idsEnviados = new Set();
  for (const item of pendientes) {
    await sock.sendMessage(item.enviarA || item.chatOrigen, {
      text: `⏰ *Recordatorio*\n\n${item.texto}`
    });
    idsEnviados.add(item.id);
    log.ok(`Recordatorio local enviado: ${item.id}`);
  }

  const actualizada = lista.map((item) => idsEnviados.has(item.id)
    ? { ...item, enviado: true, estado: 'enviado', enviadoEn: ahora(), actualizado: ahora() }
    : item);
  await guardarLocales(actualizada);
}

export function iniciarMonitorRecordatorios(sock) {
  if (monitorActivo) return;
  if (!CONFIG.firebase.recordatorios?.activados) return;

  monitorActivo = true;
  const intervalo = CONFIG.firebase.recordatorios.revisarCadaMs || 30000;

  setInterval(async () => {
    try {
      await revisarFirebase(sock);
      await revisarLocales(sock);
    } catch (error) {
      log.warn(`Error revisando recordatorios: ${error.message}`);
    }
  }, intervalo);

  // Primera revisión al conectar, por si había pendientes mientras el bot estuvo apagado.
  setTimeout(() => {
    revisarFirebase(sock).catch((error) => log.warn(`Error inicial recordatorios Firebase: ${error.message}`));
    revisarLocales(sock).catch((error) => log.warn(`Error inicial recordatorios locales: ${error.message}`));
  }, 3000);

  log.ok(`Monitor de recordatorios iniciado cada ${Math.round(intervalo / 1000)}s.`);
}
