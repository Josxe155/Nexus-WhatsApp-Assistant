// =====================================================
// CONTEXTO TEMÁTICO
// =====================================================
// Ayuda a Nexus a no quedarse pegado al tema anterior cuando el usuario
// cambia rápido de asunto. No borra la memoria: solo le da prioridad
// fuerte al mensaje actual cuando detecta cambio brusco.
// =====================================================

const STOPWORDS = new Set([
  'a', 'al', 'algo', 'ante', 'asi', 'así', 'con', 'como', 'cómo', 'cual', 'cuál',
  'cuando', 'cuándo', 'de', 'del', 'desde', 'dime', 'el', 'ella', 'ellos', 'en',
  'entre', 'era', 'eres', 'es', 'esa', 'ese', 'eso', 'esta', 'está', 'estas',
  'este', 'esto', 'estos', 'fue', 'ha', 'hay', 'haz', 'hacer', 'la', 'las',
  'le', 'lo', 'los', 'me', 'mi', 'mis', 'muy', 'no', 'nos', 'o', 'para', 'pero',
  'por', 'porque', 'que', 'qué', 'se', 'si', 'sí', 'sin', 'sobre', 'su', 'sus',
  'te', 'tu', 'tus', 'un', 'una', 'unas', 'uno', 'unos', 'y', 'ya', 'yo'
]);

function normalizar(texto = '') {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function tokens(texto = '') {
  return normalizar(texto)
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^a-z0-9ñ\s]/gi, ' ')
    .split(/\s+/g)
    .map((t) => t.trim())
    .filter((t) => t.length >= 4 && !STOPWORDS.has(t));
}

function similitudJaccard(a = [], b = []) {
  const setA = new Set(a);
  const setB = new Set(b);
  if (!setA.size || !setB.size) return 0;

  let interseccion = 0;
  for (const item of setA) {
    if (setB.has(item)) interseccion += 1;
  }

  const union = new Set([...setA, ...setB]).size;
  return union ? interseccion / union : 0;
}

function pareceRespuestaDependiente(texto = '') {
  const t = normalizar(texto).trim();
  if (!t) return false;

  // Mensajes así suelen depender del mensaje anterior y NO deben cortar contexto.
  return /^(si|sí|no|ok|dale|continua|continúa|sigue|eso|esa|ese|verdad|claro|aja|ajá|exacto|correcto|tambien|también|y eso|por que|porque|explica mas|explica más)\b/.test(t);
}

export function detectarCambioTemaDrastico({ textoActual = '', contextoPrevio = '' } = {}) {
  const actual = tokens(textoActual);
  const previo = tokens(contextoPrevio).slice(-120);

  if (actual.length < 3 || previo.length < 6) {
    return { cambio: false, similitud: 1, motivo: 'poca_informacion' };
  }

  if (pareceRespuestaDependiente(textoActual)) {
    return { cambio: false, similitud: 1, motivo: 'respuesta_dependiente' };
  }

  const similitud = similitudJaccard(actual, previo);
  const cambio = similitud <= 0.08;

  return {
    cambio,
    similitud,
    motivo: cambio ? 'baja_similitud_tematica' : 'contexto_compatible'
  };
}

export function instruccionCambioTema({ textoActual = '', contextoPrevio = '' } = {}) {
  const resultado = detectarCambioTemaDrastico({ textoActual, contextoPrevio });
  if (!resultado.cambio) return '';

  return (
    'Cambio de tema detectado: el mensaje actual parece tratar un asunto distinto al contexto reciente. ' +
    'Prioriza el mensaje actual, no arrastres conclusiones del tema anterior y usa la memoria solo si aporta un dato estable del usuario.'
  );
}
