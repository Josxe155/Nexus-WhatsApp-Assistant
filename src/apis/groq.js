// API GROQ
// - Se usa como IA principal para texto.
// - También transcribe audios con Whisper.
// - Responde semi corto para ahorrar tokens.
// - La clave se configura únicamente en src/configuracion.js.

import axios from 'axios';
import FormData from 'form-data';
import { CONFIG } from '../configuracion.js';
import { conPersonalidadNexus } from '../modulos/personalidad.js';

const apiKey = () => {
  const key = CONFIG.apiKeys?.groq || '';
  return key.startsWith('PEGA_AQUI_') ? '' : key;
};

function limitarEntrada(texto = '', opciones = {}) {
  const max = Math.min(12000, Math.max(CONFIG.ahorroTokens.maxCaracteresEntradaTexto || 3500, Number(opciones.maxInputChars) || 0));
  return String(texto).slice(0, max);
}

export async function preguntarGroqTexto(texto, opciones = {}) {
  if (!apiKey()) throw new Error('GROQ API key no configurada en src/configuracion.js');

  const model = process.env.GROQ_TEXT_MODEL || 'openai/gpt-oss-20b';
  const { data } = await axios.post(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      model,
      ...(model.startsWith('openai/gpt-oss-') ? {reasoning_effort:'low'} : {}),
      messages: [
        { role: 'system', content: conPersonalidadNexus(CONFIG.promptIA) },
        { role: 'user', content: limitarEntrada(texto, opciones) }
      ],
      temperature: opciones.temperature ?? 0.6,
      max_completion_tokens: opciones.max_tokens ?? Math.max(512, CONFIG.ahorroTokens.maxTokensRespuesta || 360)
    },
    {
      timeout: 30000,
      headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' }
    }
  );

  const respuesta = data?.choices?.[0]?.message?.content?.trim();
  if (!respuesta) throw new Error('Groq respondió vacío');
  return respuesta;
}

export async function transcribirAudioGroq({ buffer, filename = 'audio.ogg' }) {
  if (!apiKey()) throw new Error('GROQ API key no configurada en src/configuracion.js');

  const form = new FormData();
  form.append('file', buffer, { filename });
  form.append('model', CONFIG.modelos.groqAudio);
  form.append('response_format', 'json');
  form.append('language', 'es');

  const { data } = await axios.post('https://api.groq.com/openai/v1/audio/transcriptions', form, {
    timeout: 60000,
    headers: { Authorization: `Bearer ${apiKey()}`, ...form.getHeaders() }
  });

  const texto = data?.text?.trim();
  if (!texto) throw new Error('Groq Whisper no pudo transcribir el audio');
  return texto;
}
