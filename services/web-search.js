'use strict';

// Solo consultas públicas solicitadas expresamente. No se envían números de
// WhatsApp, historial, identificadores del chat, documentos ni credenciales.
// API pública oficial de Wikimedia: https://www.mediawiki.org/wiki/API:Search
// No es un índice general de Internet ni se anuncian noticias en tiempo real.
const WIKI_ENDPOINT = 'https://es.wikipedia.org/w/api.php';
const MAX_QUERY = 240;
const MAX_JSON = 256 * 1024;
const TIMEOUT_MS = 7000;
const MAX_RESULTS = 3;
const PRIVATE_CHAT = /^\d{1,24}@(s\.whatsapp\.net|lid)$/i;

const REQUEST = /^(?:(?:@?nexus)\s*[,;:!-]?\s+)?(?:(?:por favor\s*[,;:]?\s+)?)(?:(?:puedes|podr[ií]as|quiero que)\s+)?(?:busca(?:r|me)?|b[uú]scame|busques|investiga(?:r|me)?|investigues|consulta(?:r|me)?|consultes|haz\s+una\s+b[uú]squeda|realiza\s+una\s+b[uú]squeda)(?:(?:\s+informaci[oó]n)?\s+(?:en\s+(?:internet|la\s+web|web|wikipedia|l[ií]nea)|por\s+internet)|\s+informaci[oó]n\s+(?:sobre|de|acerca\s+de))(?=$|[\s,:;.!?¿¡-])/iu;

function parseWebSearch(text) {
  if (typeof text !== 'string') return null;
  const matches = [];
  // No se adjuntan automáticamente fragmentos del chat que no sean consultas.
  for (const raw of text.slice(0, 8192).split(/\r?\n/).slice(0, 32)) {
    const line = raw.trim().replace(/^[¿¡]+/, '');
    const match = line.match(REQUEST);
    if (!match) continue;
    const query = line.slice(match[0].length)
      .trim().replace(/^[:;,!\-¿¡]+\s*/, '')
      .replace(/^(?:informaci[oó]n\s+)?(?:sobre|de|acerca\s+de)\s+/i, '')
      .replace(/\s+por\s+favor[.!?]*$/i, '')
      .replace(/[?!¡¿]+$/, '').trim();
    matches.push(query);
  }
  if (!matches.length) return null;
  if (matches.length !== 1) return { query: '', reason: 'multiple' };
  return { query: matches[0] };
}

function validateQuery(value) {
  if (typeof value !== 'string') return { reason: 'empty' };
  if (/[\r\n]/.test(value)) return { reason: 'multiple' };
  const query = value.trim();
  if (!query) return { reason: 'empty' };
  if (query.length > MAX_QUERY) return { reason: 'long' };
  // No interpretar enlaces ni transferir secretos/números de contacto a un
  // proveedor público. El filtro es preventivo, no garantiza anonimización.
  if (/https?:\/\/|\bwww\.|\b[^\s@]+@[^\s@]+\.[^\s@]+|@(?:s\.whatsapp\.net|lid)\b/i.test(query) ||
      /(?:\+?\d[\s().-]*){8,}\d/.test(query) ||
      /\b(?:sk-[\w-]{10,}|AIza[\w-]{20,}|bearer\s+\S+|gh[pousr]_[\w-]{10,})\b/i.test(query) ||
      /\b(?:contrase[nñ]a|password|api[_ -]?key|token|cookie|secreto|clave\s+privada)\s*[:=]\s*\S+/iu.test(query) ||
      /\b(?:mi|mis)\s+(?:contrase[nñ]a|password|api[_ -]?key|token|correo electr[oó]nico|n[uú]mero de tel[eé]fono)\b/iu.test(query)) {
    return { reason: 'private' };
  }
  if (/[\u0000-\u001f\u007f]/.test(query)) return { reason: 'private' };
  return { query };
}

function shortPlain(text, maxWords, maxChars) {
  if (typeof text !== 'string') return '';
  const plain = text.replace(/<[^<>]{1,500}>/g, '')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const words = plain.split(' ');
  const shortened = words.slice(0, maxWords).join(' ');
  if (shortened.length > maxChars) return shortened.slice(0, maxChars - 1).trimEnd() + '…';
  return shortened + (words.length > maxWords ? '…' : '');
}

async function readBoundedJson(response) {
  if (!response?.ok) throw new Error('Wikimedia no disponible');
  const declared = Number(response.headers?.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_JSON) throw new Error('Respuesta demasiado grande');
  if (!response.body?.getReader) throw new Error('Respuesta sin flujo de lectura');
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_JSON) {
        await reader.cancel().catch(() => {});
        throw new Error('Respuesta demasiado grande');
      }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function canonicalWikiLink(page) {
  if (!Number.isSafeInteger(page.pageid) || page.pageid <= 0) return null;
  try {
    const url = new URL(page.fullurl);
    if (url.origin === 'https://es.wikipedia.org' && !url.username && !url.password &&
        !/[\n\r\s]/.test(url.href) && url.href.length <= 320) return url.href;
  } catch {}
  // ID retornado por MediaWiki, no un enlace tomado de datos arbitrarios.
  return `https://es.wikipedia.org/?curid=${page.pageid}`;
}

function formatResults(data, query) {
  if (data?.error) throw new Error('Error en la API de Wikimedia');
  const raw = Array.isArray(data?.query?.pages) ? data.query.pages : [];
  const pages = raw.slice(0, 16).sort((a, b) => (a?.index ?? 99) - (b?.index ?? 99));
  const results = [];
  const seen = new Set();
  for (const page of pages) {
    if (!page || page.ns !== 0 || page.missing || seen.has(page.pageid)) continue;
    const link = canonicalWikiLink(page);
    const title = shortPlain(page.title, 18, 120);
    if (!link || !title) continue;
    seen.add(page.pageid);
    const summary = shortPlain(page.extract, 20, 220);
    results.push(`${results.length + 1}. ${title}\n${summary ? summary + '\n' : ''}${link}`);
    if (results.length >= MAX_RESULTS) break;
  }
  const more = 'https://duckduckgo.com/?' + new URLSearchParams({ q: query }).toString();
  if (!results.length) {
    return 'No encontré resultados verificables en Wikipedia en español. Puedes ampliar la búsqueda en DuckDuckGo (enlace para abrir, no resultados consultados):\n' + more;
  }
  return '🔎 Resultados de Wikipedia en español (extractos y enlaces de los artículos):\n\n' +
    results.join('\n\n') + '\n\nEsta consulta es informativa: no busca en toda la web ni verifica noticias o datos en tiempo real. Para ampliar, abre esta búsqueda en DuckDuckGo:\n' + more;
}

async function buscarWeb({ chatId, query, reason, fetchImpl = globalThis.fetch } = {}) {
  // Defensa adicional: nunca consulta servicios externos desde un grupo.
  if (typeof chatId !== 'string' || !PRIVATE_CHAT.test(chatId)) return null;
  const checked = reason ? { reason } : validateQuery(query);
  if (checked.reason === 'multiple') return 'Escríbeme una sola consulta explícita de Internet por mensaje.';
  if (checked.reason === 'empty') return 'Dime qué tema quieres buscar en Internet (por ejemplo: «busca en la web qué es la fotosíntesis»).';
  if (checked.reason === 'long') return `Reduce la consulta a ${MAX_QUERY} caracteres para que no se recorte información importante.`;
  if (checked.reason) return 'Por privacidad, no enviaré enlaces, números de contacto ni posibles credenciales a la búsqueda pública. Escribe únicamente el tema público que quieres buscar.';
  const url = new URL(WIKI_ENDPOINT);
  url.search = new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: checked.query, gsrnamespace: '0',
    gsrlimit: String(MAX_RESULTS), gsrwhat: 'text', prop: 'extracts|info',
    inprop: 'url', exintro: '1', explaintext: '1', exsentences: '2',
    exlimit: String(MAX_RESULTS), format: 'json', formatversion: '2',
  }).toString();
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: 'application/json', 'User-Agent': 'Nexus-WhatsApp-Assistant/2.0 (https://github.com/Josxe155/Nexus-WhatsApp-Assistant)' },
    });
    return formatResults(await readBoundedJson(response), checked.query);
  } catch {
    // No registrar URLs con consultas privadas ni detalles internos del fallo.
    return 'No pude consultar Wikipedia en este momento. No he verificado resultados. Inténtalo más tarde o abre una búsqueda pública en DuckDuckGo:\nhttps://duckduckgo.com/?' + new URLSearchParams({ q: checked.query }).toString();
  }
}

module.exports = { parseWebSearch, buscarWeb, validateQuery };
