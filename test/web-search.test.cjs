'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseWebSearch, buscarWeb, validateQuery } = require('../services/web-search');

const dm = ('1234'+'567890'+'@s.whatsapp.net');
const fakeJson = body => new Response(JSON.stringify(body), {
  headers: { 'content-type': 'application/json' },
});

test('reconoce únicamente búsquedas públicas solicitadas, con variantes naturales', () => {
  for (const input of [
    'busca en internet sobre la fotosíntesis',
    'Búscame en la web la fotosíntesis',
    '¿Podrías investigar en internet la fotosíntesis?',
    '@Nexus, busca en Wikipedia la fotosíntesis',
    'Busca información sobre la fotosíntesis',
    'haz una búsqueda en internet: la fotosíntesis',
  ]) assert.deepEqual(parseWebSearch(input), { query: 'la fotosíntesis' }, input);
  assert.equal(parseWebSearch('cuéntame qué es la fotosíntesis'), null);
  assert.equal(parseWebSearch('me gusta buscar cosas en internet'), null);
  assert.equal(parseWebSearch('busca a mi amiga'), null);
  assert.deepEqual(parseWebSearch('busca en internet'), { query: '' });
  assert.deepEqual(parseWebSearch('Mi otra conversación\nbusca en internet la fotosíntesis\nNo compartas esto'), { query: 'la fotosíntesis' });
  assert.equal(parseWebSearch('busca en internet sobre Marte\nbusca en internet agua').reason, 'multiple');
});

test('bloquea grupos y destinos no privados, sin siquiera consultar la red', async () => {
  const fetchImpl = async () => { throw new Error('no debería consultar la red'); };
  for (const chatId of ['12345678@g.us', 'status@broadcast', '123@newsletter', 'https://example.com', '', undefined]) {
    assert.equal(await buscarWeb({ chatId, query: 'Marte', fetchImpl }), null);
  }
});

test('bloquea datos sensibles, enlaces, consultas vacías y excesivas antes de consultar', async () => {
  let requests = 0;
  const fetchImpl = async () => { requests++; throw new Error('no debería llegar'); };
  for (const query of ['https://169.254.169.254/latest', 'www.ejemplo.com', 'correo@ejemplo.com',
    '+593 99 123 4567', 'api_key=abcdef', 'mi contraseña', 'token: s3cr3t',
    'sk-example_token_secret', 'hola\nsegundo']) {
    assert.ok(validateQuery(query).reason, query);
    const result = await buscarWeb({ chatId: dm, query, fetchImpl });
    assert.match(result, /privacidad|una sola/i);
  }
  assert.match(await buscarWeb({ chatId: dm, query: '', fetchImpl }), /Dime qué/);
  assert.match(await buscarWeb({ chatId: dm, query: 'a'.repeat(241), fetchImpl }), /240 caracteres/);
  assert.equal(requests, 0);
});

test('busca por API oficial sin mandar JID, contexto ni claves; devuelve extractos y enlaces reales', async () => {
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls++;
    assert.equal(url.origin, 'https://es.wikipedia.org');
    assert.equal(url.pathname, '/w/api.php');
    assert.equal(url.searchParams.get('gsrsearch'), 'Marte');
    assert.equal(url.searchParams.get('generator'), 'search');
    assert.equal(url.searchParams.get('gsrlimit'), '3');
    assert.equal(url.searchParams.get('explaintext'), '1');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(url.href.includes(dm), false);
    assert.ok(options.signal instanceof AbortSignal);
    return fakeJson({ query: { pages: [
      { pageid: 2, index: 2, ns: 0, title: 'Planeta', extract: 'Un planeta.', fullurl: 'https://es.wikipedia.org/wiki/Planeta' },
      { pageid: 1, index: 1, ns: 0, title: 'Marte', extract: 'Marte es el cuarto planeta del sistema solar.', fullurl: 'https://es.wikipedia.org/wiki/Marte_(planeta)' },
      { pageid: 3, index: 3, ns: 0, title: 'Tercera', extract: 'Una explicación.', fullurl: 'https://evil.example/malicious' },
    ] } });
  };
  const result = await buscarWeb({ chatId: dm, query: 'Marte', history: 'ESTO NO SE ENVÍA', fetchImpl });
  assert.equal(calls, 1);
  assert.match(result, /1\. Marte/);
  assert.match(result, /Marte es el cuarto planeta/);
  assert.match(result, /https:\/\/es\.wikipedia\.org\/wiki\/Marte/);
  assert.match(result, /https:\/\/es\.wikipedia\.org\/\?curid=3/);
  assert.doesNotMatch(result, /evil\.example|ESTO NO SE ENVÍA/);
  assert.match(result, /no busca en toda la web/);
  assert.match(result, /https:\/\/duckduckgo\.com\/\?q=Marte/);
});

test('solo incluye resultados válidos y recorta extractos', async () => {
  const response = fakeJson({ query: { pages: [
    null,
    { pageid: 1, index: 1, ns: 1, title: 'Discusión', extract: 'No debe aparecer' },
    { pageid: 2, index: 2, ns: 0, title: 'Marte', extract: 'palabra '.repeat(100) },
    { pageid: 2, index: 3, ns: 0, title: 'Duplicado' },
    { pageid: 3, index: 4, ns: 0, missing: true, title: 'Ausente' },
  ] } });
  const result = await buscarWeb({ chatId: dm, query: 'Marte', fetchImpl: async () => response });
  assert.match(result, /Marte/);
  assert.doesNotMatch(result, /Discusión|Duplicado|Ausente/);
  assert.ok((result.match(/palabra/g) || []).length <= 20);
});

test('sin resultados, error de servicio o respuesta excesiva, no inventa un resultado', async () => {
  const query = 'tema';
  const empty = await buscarWeb({ chatId: dm, query, fetchImpl: async () => fakeJson({ query: { pages: [] } }) });
  assert.match(empty, /No encontré resultados verificables/);
  assert.match(empty, /no resultados consultados/);
  for (const fetchImpl of [
    async () => { throw new Error('network'); },
    async () => new Response('fail', { status: 503 }),
    async () => fakeJson({ error: { code: 'search-error' } }),
    async () => new Response('x'.repeat(256 * 1024 + 1)),
    async () => new Response('{}', { headers: { 'content-length': String(512 * 1024) } }),
  ]) {
    const result = await buscarWeb({ chatId: dm, query, fetchImpl });
    assert.match(result, /No pude consultar Wikipedia/);
    assert.match(result, /No he verificado resultados/);
  }
});
