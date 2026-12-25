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

test('Pollinations selecciona solo catálogo gratuito, entrega bytes válidos y no expone la clave en URLs',async()=>{
 const {chooseModel,generarImagenGratis}=await import('../src/apis/pollinations-free.js');
 assert.equal(chooseModel([{id:'texto',input_modalities:['text']},{id:'visual',input_modalities:['text','image']}],'vision'),'visual');
 assert.equal(chooseModel([{id:'texto',input_modalities:['text']}],'vision'),'');
 const previous=process.env.POLLINATIONS_API_KEY;process.env.POLLINATIONS_API_KEY='fixture-pollinations';
 let requests=[];
 const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(300)]);
 const mock={get:async(url,options)=>{
   requests.push(url);assert.equal(url.includes('fixture-pollinations'),false);
   if(url.includes('/models?')){assert.equal(options.headers?.Authorization,undefined);return {data:[{id:'test-free-image'}]};}
   assert.equal(options.headers.Authorization,'Bearer fixture-pollinations');
   return {data:png,headers:{'content-type':'image/png'}};
 }};
 try{
  const result=await generarImagenGratis('un gato',mock);
  assert.equal(result.mime,'image/png');
  assert.equal(requests.length,2);
  assert.match(requests[0],/free=true/);
  assert.match(requests[1],/model=test-free-image/);
  await assert.rejects(generarImagenGratis('gato',{get:async(url)=>url.includes('/models?')?{data:[{id:'test-free-image'}]}:{data:Buffer.from('error'),headers:{'content-type':'application/json'}}}));
 }finally{if(previous===undefined)delete process.env.POLLINATIONS_API_KEY;else process.env.POLLINATIONS_API_KEY=previous;}
});

test('petición de imagen natural envía una imagen real; nunca funciona en grupos ni con IA apagada',async()=>{
 const vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
 let enabled=true,calls=0;
 const filename=path.resolve(__dirname,'../services/image-generation.js');
 const module={exports:{}};
 const req=require('node:module').createRequire(filename);
 vm.compileFunction(fs.readFileSync(filename,'utf8'),['require','module','__dirname'])(id=>id==='./firebase'?{isChatbotEnabled:async()=>enabled,isChatMuted:async()=>false}:req(id),module,path.dirname(filename));
 const {imageRequest,sendGeneratedImage}=module.exports;
 assert.equal(imageRequest('genera una imagen de un gato').prompt,'un gato');
 assert.equal(imageRequest('#imagen gato'),null);
 for(const phrase of ['haz una imagen de un gato','realiza una imagen de un gato','créame una imagen de un gato','¿podrías hacer una imagen de un gato?','quiero que generes una imagen de un gato'])assert.equal(imageRequest(phrase).prompt,'un gato',phrase);
 assert.equal(imageRequest('hola gato'),null);
 const sent=[], replies=[];
 const sock={sendMessage:async(jid,body)=>sent.push({jid,body})};
 const load=async()=>({generarImagenGratis:async()=>{calls++;return {buffer:Buffer.from('fixture-image'),mime:'image/png'}}});
 const msg={key:{remoteJid:'100@s.whatsapp.net'}};
 await sendGeneratedImage(sock,msg,'gato',async t=>replies.push(t),{load});
 assert.equal(sent.length,1);assert.ok(sent[0].body.image);assert.equal(calls,1);assert.equal(replies.length,0);
 await sendGeneratedImage(sock,{key:{remoteJid:'100@g.us'}},'gato',async t=>replies.push(t),{load});
 enabled=false;await sendGeneratedImage(sock,msg,'gato',async t=>replies.push(t),{load});
 assert.equal(calls,1);
 enabled=true;await sendGeneratedImage(sock,msg,'gato',async t=>replies.push(t),{load:async()=>({generarImagenGratis:async()=>{throw Error('cuota')}})});
 assert.match(replies[0],/No pude generar/);assert.equal(sent.length,1);
});

test('catálogo oficial vacío utiliza Classic gratis una vez y respeta espera de 45 segundos',async()=>{
 const {generarImagenGratis}=await import('../src/apis/pollinations-free.js');
 const before=process.env.POLLINATIONS_API_KEY;process.env.POLLINATIONS_API_KEY='fixture-key';
 let classicCalls=0;
 const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(300)]);
 const mock={get:async(url,options)=>{
   if(url.includes('/models?'))return {data:[]};
   assert.match(url,/^https:\/\/image\.pollinations\.ai\/prompt\//);
   assert.deepEqual(options.headers,{});
   classicCalls++;return {data:png,headers:{'content-type':'image/png'}};
 }};
 try{const answer=await generarImagenGratis('gato',mock);assert.equal(answer.classic,true);
 await assert.rejects(generarImagenGratis('otro gato',mock),/45 segundos/);assert.equal(classicCalls,1);}
 finally{if(before===undefined)delete process.env.POLLINATIONS_API_KEY;else process.env.POLLINATIONS_API_KEY=before;}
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
