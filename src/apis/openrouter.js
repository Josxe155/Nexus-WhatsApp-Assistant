// API OPENROUTER
// - Se usa como respaldo si Groq o Pollinations fallan.
// - Tiene fallback de modelos para evitar slugs no disponibles.
// - La clave se configura únicamente en src/configuracion.js.

import axios from 'axios';
import { CONFIG } from '../configuracion.js';

const apiKey = () => {
  const key = CONFIG.apiKeys?.openrouter || '';
  return key.startsWith('PEGA_AQUI_') ? '' : key;
};

function limitarEntrada(texto = '', opciones = {}) {
  const max = Math.min(12000, Math.max(CONFIG.ahorroTokens.maxCaracteresEntradaTexto || 3500, Number(opciones.maxInputChars) || 0));
  return String(texto).slice(0, max);
}

function modelosOpenRouter() {
  return [...new Set([CONFIG.modelos.openrouterTexto, ...(CONFIG.modelos.openrouterRespaldo || [])].filter(Boolean))];
}

async function intentarOpenRouter(modelo, texto, opciones = {}) {
  const { data } = await axios.post(
    'https://openrouter.ai/api/v1/chat/completions',
    {
      model: modelo,
      messages: [
        { role: 'system', content: CONFIG.promptIA },
        { role: 'user', content: limitarEntrada(texto, opciones) }
      ],
      temperature: opciones.temperature ?? 0.75,
      max_tokens: opciones.max_tokens ?? CONFIG.ahorroTokens.maxTokensRespuesta
    },
    {
      timeout: 30000,
      headers: {
        Authorization: `Bearer ${apiKey()}`,
        'Content-Type': 'application/json',
        'X-Title': CONFIG.nombreBot
      }
    }
  );

  const respuesta = data?.choices?.[0]?.message?.content?.trim();
  if (!respuesta) throw new Error(`OpenRouter respondió vacío con ${modelo}`);
  return respuesta;
}

export async function preguntarOpenRouterTexto(texto, opciones = {}) {
  if (!apiKey()) throw new Error('OPENROUTER API key no configurada en src/configuracion.js');

  let ultimoError;
  for (const modelo of modelosOpenRouter()) {
    try {
      return await intentarOpenRouter(modelo, texto, opciones);
    } catch (error) {
      ultimoError = error;
    }
  }

  throw ultimoError || new Error('OpenRouter no respondió');
}
