'use strict';
// Comprobaciones de catálogo y autenticación, nunca peticiones de inferencia.
// No se registran claves, respuestas completas ni contenido de conversaciones.
const config = require('../config');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const clean = value => typeof value === 'string' && !value.includes('PEGA_AQUI') ? value.trim() : '';
async function checkProviders(logger=console, request=fetch) {
  const groqModel = process.env.GROQ_TEXT_MODEL || 'openai/gpt-oss-20b';
  const geminiModel = process.env.GEMINI_VISION_MODEL || 'gemini-3.5-flash-lite';
  const checks = [
    {name:'Groq',model:groqModel,key:clean(process.env.GROQ_API_KEY||config.GROQ_API_KEY),url:'https://api.groq.com/openai/v1/models',check:(d)=>d?.data?.some(x=>x.id===groqModel)},
    {name:'Gemini',model:geminiModel,key:clean(process.env.GEMINI_API_KEY||config.GEMINI_API_KEY),url:'https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(geminiModel),check:d=>Array.isArray(d?.supportedGenerationMethods)&&d.supportedGenerationMethods.includes('generateContent')},
    {name:'OpenRouter',model:'openrouter/free',key:clean(process.env.OPENROUTER_API_KEY||config.OPENROUTER_API_KEY),url:'https://openrouter.ai/api/v1/key',check:d=>!!d?.data},
  ];
  await Promise.all(checks.map(async c=>{
    const tag='[IA] '+c.name+' ('+c.model+'): ';
    if(!c.key) {logger.warn(tag+'clave no configurada.');return;}
    try {
      const headers=c.name==='Gemini'?{'x-goog-api-key':c.key}:{Authorization:'Bearer '+c.key};
      const r=await request(c.url,{headers,signal:AbortSignal.timeout(10000)});
      if(!r.ok){logger.warn(tag+'HTTP '+r.status+'; revisar acceso.');return;}
      const d=await r.json();
      if(c.check(d))logger.info(tag+(c.name==='OpenRouter'?'clave aceptada; inferencia pendiente.':'modelo visible; inferencia pendiente.'));
      else logger.warn(tag+'modelo o acceso no confirmado.');
    }catch(_){logger.warn(tag+'no se pudo comprobar conexión.');}
  }));
  try { const {diagnosticoPollinations}=await import(pathToFileURL(path.resolve(__dirname,'../src/apis/pollinations-free.js')).href); await diagnosticoPollinations(logger); }catch(_){logger.warn('[IA] Pollinations: diagnóstico no disponible.');}
}
module.exports={checkProviders};
