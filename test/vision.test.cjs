'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
test('payload Gemini adjunta imagen, vídeo o PDF actual incluso sin caption',async()=>{
 const {construirGemini}=await import('../src/apis/vision.js');
 for(const [tipo,mimeType] of [['imagen','image/jpeg'],['sticker','image/webp'],['video','video/mp4'],['documento','application/pdf']]){
  const p=construirGemini({buffer:Buffer.from('fixture'),mimeType,tipo});
  assert.equal(p.contents[0].parts[1].inline_data.mime_type,mimeType);
  assert.equal(p.contents[0].parts[1].inline_data.data,Buffer.from('fixture').toString('base64'));
  assert.match(p.contents[0].parts[0].text,/Describe y explica/);
 }
});
test('respaldo gratuito transporta imagen real, fotogramas y PDF extraído sin plugins de pago',async()=>{
 const {construirOpenRouter}=await import('../src/apis/vision.js');
 const p=construirOpenRouter({buffer:Buffer.from('image'),mimeType:'image/jpeg',tipo:'imagen'});
 assert.equal(p.model,'openrouter/free');
 assert.equal(p.messages[0].content[1].type,'image_url');
 const video=construirOpenRouter({buffer:Buffer.from('video'),mimeType:'video/mp4',tipo:'video',frames:[Buffer.from('frame1'),Buffer.from('frame2')]});
 assert.equal(video.messages[0].content.length,3);
 assert.match(video.messages[0].content[0].text,/no del video completo/);
 const pdf=construirOpenRouter({buffer:Buffer.from('pdf'),mimeType:'application/pdf',tipo:'documento',extractedText:'información extraída'});
 assert.match(pdf.messages[0].content[0].text,/información extraída/);
 assert.throws(()=>construirOpenRouter({buffer:Buffer.from('pdf'),mimeType:'application/pdf',tipo:'documento'}));
 assert.equal(Object.hasOwn(pdf,'plugins'),false);
});
test('Gemini y OpenRouter usan las claves solo en headers con HTTP simulado',async()=>{
 const {analizarGemini,analizarOpenRouterVision}=await import('../src/apis/vision.js');
 const oldG=process.env.GEMINI_API_KEY,oldO=process.env.OPENROUTER_API_KEY;
 process.env.GEMINI_API_KEY='fixture-gemini';process.env.OPENROUTER_API_KEY='fixture-openrouter';
 try{
   const input={tipo:'imagen',mimeType:'image/png',buffer:Buffer.from('fixture')};
   assert.equal(await analizarGemini(input,{post:async(url,body,opts)=>{assert.match(url,/gemini-3\.5-flash-lite:generateContent/);assert.equal(opts.headers['x-goog-api-key'],'fixture-gemini');assert.equal(url.includes('fixture-gemini'),false);return {data:{candidates:[{content:{parts:[{thought:true,text:'interno'},{text:'análisis'}]}}]}}}}),'análisis');
   assert.equal(await analizarOpenRouterVision(input,{post:async(url,body,opts)=>{assert.equal(body.model,'openrouter/free');assert.equal(opts.headers.Authorization,'Bearer fixture-openrouter');return {data:{choices:[{message:{content:'respaldo'}}]}}}}),'respaldo');
 }finally{if(oldG===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=oldG;if(oldO===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=oldO;}
});

test('descarga por flujo rechaza tamaño real excesivo aunque no se declare',async()=>{
 const {leerStreamAcotado}=await import('../src/modulos/archivos.js');
 const {Readable}=require('node:stream');
 assert.deepEqual(await leerStreamAcotado(Readable.from([Buffer.from('ab'),Buffer.from('cd')]),4),Buffer.from('abcd'));
 await assert.rejects(()=>leerStreamAcotado(Readable.from([Buffer.from('ab'),Buffer.from('cde')]),4),/límite/);
});
test('no procesa visualización única envuelta ni DOCX con directorio inválido',async()=>{
 const {prepararContenidoUsuario,docxDentroDeLimite}=await import('../src/modulos/archivos.js');
 const msg={message:{ephemeralMessage:{message:{viewOnceMessageV2:{message:{imageMessage:{}}}}}}};
 assert.equal((await prepararContenidoUsuario(null,msg)).tipo,'no_soportado');
 assert.equal(docxDentroDeLimite(Buffer.from('archivo dudoso')),false);
});

test('visión conversa sin hacer un resumen cuando no hay análisis explícito',async()=>{
 const {visualRequestMode}=require('../services/nwa-chatbot');
 const {construirGemini,construirOpenRouter}=await import('../src/apis/vision.js');
 for(const tipo of ['imagen','sticker','gif','video']){
  const mode=visualRequestMode({tipo,userText:''});
  assert.equal(mode.conversational,true);
  const gemini=construirGemini({tipo,buffer:Buffer.from('fixture'),mimeType:'image/png',...mode});
  assert.match(gemini.contents[0].parts[0].text,/conversación de WhatsApp/);
  const router=construirOpenRouter({tipo,buffer:Buffer.from('fixture'),mimeType:'image/png',...mode});
  assert.match(router.messages[0].content[0].text,/No redactes un resumen/);
 }
 assert.equal(visualRequestMode({tipo:'imagen',userText:'descríbeme la imagen'}).conversational,false);
 assert.equal(visualRequestMode({tipo:'video',userText:''},'Analiza este vídeo').conversational,false);
 assert.equal(visualRequestMode({tipo:'documento',texto:'documento'}).conversational,false);
});
