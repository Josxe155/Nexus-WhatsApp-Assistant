// Selección dinámica de modelos gratuitos oficiales; sin URL de credenciales,
// compras de saldo, modelos de pago ni solicitudes de generación para diagnosticar.
import axios from 'axios';
import { CONFIG } from '../configuracion.js';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const base=require('../../config.js');
const API='https://gen.pollinations.ai';
const clean = v=>typeof v==='string'&&!v.includes('PEGA_AQUI')?v.trim().replace(/^['"]|['"]$/g,''):'';
const secret=()=>clean(process.env.POLLINATIONS_API_KEY||base.POLLINATIONS_API_KEY||CONFIG.apiKeys?.pollinations||CONFIG.generacionMedia?.pollinationsApiKey);
const getHeaders=()=>{const key=secret();return key?{Authorization:'Bearer '+key}:{}};
const modelId=m=>String(m?.id||m?.name||'');
const modelsFrom=data=>Array.isArray(data)?data:Array.isArray(data?.data)?data.data:[];
const modalities=m=>m?.input_modalities||m?.architecture?.input_modalities||[];
const cache=new Map();
export function chooseModel(data,kind) {
  const entries=modelsFrom(data).filter(m=>modelId(m)&&!m?.agent);
  const candidates=kind==='vision'||kind==='video-vision'?entries.filter(m=>modalities(m).includes(kind==='vision'?'image':'video')):entries;
  // Este catálogo viene de free=true + source=official, no de una lista de pago.
  if(!candidates.length)return '';
  return modelId(candidates[0]);
}
export async function selectFreeModel(kind,http=axios){
  const now=Date.now(), hit=cache.get(kind);
  if(http===axios&&hit?.expiry>now)return hit.id;
  const category=kind==='image'?'image':'text';
  const {data}=await http.get(API+'/'+category+'/models?free=true&source=official&category='+category,{headers:getHeaders(),timeout:9000,maxContentLength:3*1024*1024});
  const id=chooseModel(data,kind);
  if(!id)throw Error('No hay modelo gratuito habilitado para '+kind);
  if(http===axios)cache.set(kind,{id,expiry:now+5*60*1000});
  return id;
}
function requireKey(){if(!secret())throw Error('Pollinations no configurado');}
async function chat(kind,content,http=axios){
  requireKey();
  const selected=await selectFreeModel(kind,http);
  const {data}=await http.post(API+'/v1/chat/completions',{model:selected,messages:[{role:'user',content}],max_tokens:500},
    {headers:{...getHeaders(),'Content-Type':'application/json'},timeout:50000,maxBodyLength:20*1024*1024,maxContentLength:1024*1024});
  const answer=data?.choices?.[0]?.message?.content?.trim();
  if(!answer)throw Error('Pollinations no devolvió texto');
  return answer;
}
export async function pollinationsTexto(texto,http=axios) {
  const prompt=String(texto||'').slice(0,12000);
  return chat('text',CONFIG.promptIA+'\nMensaje del usuario:\n'+prompt,http);
}
export async function pollinationsVision(input,http=axios){
  const media=String(input.mimeType||'').split(';')[0];
  let text='Analiza el archivo actual únicamente, responde en español y no inventes. '+(input.pregunta||'Describe el contenido.');
  const content=[];
  if(input.buffer&&media.startsWith('image/')&&input.buffer.length<=12*1024*1024){
    content.push({type:'image_url',image_url:{url:'data:'+media+';base64,'+input.buffer.toString('base64')}});
  }else if(input.buffer&&media.startsWith('video/')&&input.buffer.length<=12*1024*1024){
    content.push({type:'video_url',video_url:{url:'data:'+media+';base64,'+input.buffer.toString('base64')}});
    content.unshift({type:'text',text:text.slice(0,12000)});
    return chat('video-vision',content,http);
  }else if(input.tipo==='documento'&&input.extractedText){
    text+='\nSolo texto extraído del documento, no imágenes:\n'+input.extractedText;
    return chat('text',text.slice(0,14000),http);
  }else if(input.tipo==='documento'&&!input.buffer){
    return chat('text',text.slice(0,14000),http);
  }else throw Error('Pollinations gratuito no tiene un medio compatible para este respaldo');
  content.unshift({type:'text',text:text.slice(0,12000)});
  return chat('vision',content,http);
}
export function imageMime(buffer){
  if(!Buffer.isBuffer(buffer)||buffer.length<128)return null;
  if(buffer[0]===0xff&&buffer[1]===0xd8&&buffer[2]===0xff)return 'image/jpeg';
  if(buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(buffer.subarray(0,4).toString()==='RIFF'&&buffer.subarray(8,12).toString()==='WEBP')return 'image/webp';
  return null;
}
export async function generarImagenGratis(prompt,http=axios){
  requireKey();
  const description=String(prompt||'').trim().slice(0,600);
  if(!description)throw Error('Describe la imagen');
  const selected=await selectFreeModel('image',http);
  const params=new URLSearchParams({model:selected,width:'512',height:'512'});
  const url=API+'/image/'+encodeURIComponent(description)+'?'+params;
  const r=await http.get(url,{headers:getHeaders(),responseType:'arraybuffer',timeout:90000,maxContentLength:6*1024*1024});
  const buffer=Buffer.from(r.data);
  const mime=imageMime(buffer);
  if(r.headers?.['x-error-type']||r.headers?.['retry-after']||!mime||!String(r.headers?.['content-type']||'').startsWith('image/'))throw Error('Pollinations no devolvió una imagen válida');
  return {buffer,mime};
}
export async function diagnosticoPollinations(logger=console){
  if(!secret()){logger.warn('[IA] Pollinations: clave no configurada.');return;}
  for(const kind of ['text','vision','image']){
    try{const id=await selectFreeModel(kind);logger.info('[IA] Pollinations '+kind+': catálogo gratuito '+id+'; inferencia pendiente.');}
    catch(_){logger.warn('[IA] Pollinations '+kind+': sin modelo gratuito confirmado.');}
  }
}
