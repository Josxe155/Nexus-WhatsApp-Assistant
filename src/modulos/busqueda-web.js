// =====================================================
// BÚSQUEDA WEB PARA NEXUS
// =====================================================
// Agrega contexto externo cuando el mensaje pide significado, información
// factual, lugares, personas, temas actuales o conceptos que conviene verificar.
// Nexus NO debe decirle al usuario que buscó; solo usa este contexto para responder.
// =====================================================

import axios from 'axios';
import { CONFIG } from '../configuracion.js';
import { log } from './consola.js';

function limpiar(texto = '') {
  return String(texto || '').replace(/\s+/g, ' ').trim();
}

function normalizar(texto = '') {
  return limpiar(texto).toLowerCase();
}

function recortar(texto = '', max = 900) {
  const limpio = limpiar(texto);
  return limpio.length > max ? `${limpio.slice(0, max)}...` : limpio;
}

export function deberiaBuscarEnInternet(texto = '') {
  if (!CONFIG.busquedaWeb?.activada) return false;
  const original = limpiar(texto);
  const t = normalizar(original);
  if (!t || t.length < 4) return false;

  const patrones = CONFIG.busquedaWeb.patronesActivadores || [
    'qué es', 'que es', 'quién es', 'quien es', 'dónde queda', 'donde queda',
    'qué significa', 'que significa', 'significado de', 'busca', 'investiga',
    'infórmate', 'informate', 'información sobre', 'informacion sobre',
    'explícame qué es', 'explicame que es', 'actualmente', 'hoy', 'último', 'ultimo'
  ];

  if (patrones.some((p) => t.includes(p))) return true;

  // Preguntas factuales cortas: “Chimborazo?”, “volcán Chimborazo?”
  if (/^(?:el |la |los |las )?[\p{L}\d\s.'-]{4,80}\?$/iu.test(original)) return true;

  return false;
}

function extraerConsulta(texto = '') {
  let q = limpiar(texto)
    .replace(/^nexus[\s,:;.!?¿¡-]+/iu, '')
    .replace(/^(?:qué es|que es|quién es|quien es|dónde queda|donde queda|qué significa|que significa|significado de)\s+/iu, '')
    .replace(/^(?:busca|investiga|infórmate|informate)(?:\s+(?:sobre|acerca de|de))?\s+/iu, '')
    .replace(/^(?:explícame|explicame)\s+(?:qué es|que es|sobre)?\s*/iu, '')
    .replace(/[¿?]+$/g, '')
    .trim();

  if (!q) q = limpiar(texto).replace(/[¿?]+$/g, '').trim();
  return q.slice(0, CONFIG.busquedaWeb?.maxCaracteresConsulta || 140);
}

async function buscarWikipedia(consulta) {
  const search = await axios.get('https://es.wikipedia.org/w/api.php', {
    timeout: CONFIG.busquedaWeb?.timeoutMs || 8000,
    params: {
      action: 'query',
      list: 'search',
      srsearch: consulta,
      srlimit: 1,
      format: 'json',
      utf8: 1,
      origin: '*'
    },
    headers: { 'User-Agent': 'NexusWhatsAppAI/2.1' }
  });

  const resultado = search.data?.query?.search?.[0];
  if (!resultado?.pageid) return null;

  const extract = await axios.get('https://es.wikipedia.org/w/api.php', {
    timeout: CONFIG.busquedaWeb?.timeoutMs || 8000,
    params: {
      action: 'query',
      prop: 'extracts|info',
      inprop: 'url',
      exintro: 1,
      explaintext: 1,
      pageids: resultado.pageid,
      format: 'json',
      utf8: 1,
      origin: '*'
    },
    headers: { 'User-Agent': 'NexusWhatsAppAI/2.1' }
  });

  const page = extract.data?.query?.pages?.[resultado.pageid];
  if (!page?.extract) return null;

  return {
    fuente: 'Wikipedia en español',
    titulo: page.title || resultado.title,
    resumen: recortar(page.extract, CONFIG.busquedaWeb?.maxCaracteresResultado || 900),
    url: page.fullurl || ''
  };
}

async function buscarDuckDuckGo(consulta) {
  const { data } = await axios.get('https://api.duckduckgo.com/', {
    timeout: CONFIG.busquedaWeb?.timeoutMs || 8000,
    params: {
      q: consulta,
      format: 'json',
      no_html: 1,
      skip_disambig: 1,
      kl: 'es-es'
    },
    headers: { 'User-Agent': 'NexusWhatsAppAI/2.1' }
  });

  const resumen = data?.AbstractText || data?.Answer || data?.Definition;
  if (!resumen) return null;

  return {
    fuente: data?.AbstractSource || 'DuckDuckGo',
    titulo: data?.Heading || consulta,
    resumen: recortar(resumen, CONFIG.busquedaWeb?.maxCaracteresResultado || 900),
    url: data?.AbstractURL || ''
  };
}

export async function construirContextoWebSiHaceFalta(texto = '') {
  if (!deberiaBuscarEnInternet(texto)) return '';

  const consulta = extraerConsulta(texto);
  if (!consulta) return '';

  try {
    const resultado = await buscarWikipedia(consulta).catch(() => null) ||
      await buscarDuckDuckGo(consulta).catch(() => null);

    if (!resultado?.resumen) return '';

    log.info(`Contexto web agregado para: ${consulta}`);
    return (
      `Contexto externo verificado para responder mejor. ` +
      `No digas que estás buscando ni menciones el proceso interno; integra la información de forma natural.\n` +
      `Consulta: ${consulta}\n` +
      `Fuente: ${resultado.fuente}\n` +
      `Título: ${resultado.titulo}\n` +
      `Resumen: ${resultado.resumen}`
    );
  } catch (error) {
    log.warn(`Búsqueda web falló para "${consulta}": ${error.message}`);
    return '';
  }
}
