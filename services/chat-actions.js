'use strict';
const {unwrapMessage}=require('../utils/common');
const {cleanOutput,formatWhatsAppText}=require('./own-message-audit');
const privateChat=jid=>/^\d+(?::\d+)?@(?:s\.whatsapp\.net|lid)$/.test(String(jid||''));
const normalize=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const clean=s=>String(s||'').trim();
const bare=jid=>String(jid||'').replace(/:\d+@/,'@');
function parsePollBody(value){
 const body=clean(value);
 const piped=body.split('|').map(clean).filter(Boolean);
 if(piped.length>1)return {type:'poll',question:piped[0],options:piped.slice(1)};
 let question='',choices='';
 const explicit=body.match(/^(.+?[?:])\s*(.+)$/s);
 if(explicit){question=explicit[1].replace(/:$/,'').trim();choices=explicit[2];}
 else{
  const simple=body.match(/^[¿¡]?\s*((?:qu[eé]|cu[aá]l)\s+(?:prefieres|eliges|elegir[ií]as|te gusta m[aá]s|te parece mejor|prefieren(?:\s+(?:las personas|la gente|los usuarios|ustedes|tus amigos))?|eligen(?:\s+(?:las personas|la gente|los usuarios|ustedes))?|es mejor))\s*[,:\s]+\s*(.+)$/iu);
  if(simple){question='¿'+simple[1].replace(/^[¿¡]/,'')+'?';choices=simple[2];}
 }
 const options=choices.split(/\s*(?:,|;|\s+o\s+|\s+u\s+|\s+vs\.?\s+|\s+versus\s+)\s*/iu).map(x=>clean(x).replace(/[?!.]+$/,'').trim()).filter(Boolean);
 return {type:'poll',question:question||body,options};
}
function parseAction(value){
 const text=clean(value).replace(/^(?:(?:ah ya|oye nexus|@?nexus|entonces|por favor)[,.:!\s]+)+/i,''), n=normalize(text);
 if(!text)return null;
 const poll=text.match(/^[¿¡]?(?:(?:puedes|podr[ií]as|quiero que)\s+)?(?:crea(?:r|s)?|haz(?:me)?|hacer|hagas|realiza(?:r)?|manda|env[ií]a)\s+(?:una\s+)?encuesta\s*(?:sobre\s+|de\s+|:\s*)?([\s\S]*)$/i);
 if(poll)return parsePollBody(poll[1]);
 const react=text.match(/^[¿¡]?\s*(?:(?:puedes|podr[ií]as|quiero que|necesito que)\s+)?(?:reacciona(?:r|s)?|reaccione(?:s)?|pon(?:le)?\s+una\s+reacci[oó]n|a[nñ]ade\s+una\s+reacci[oó]n)\b([\s\S]*)$/iu);
 if(react){
   const rest=clean(react[1]).replace(/[?!.]+$/,'');
   const requested=rest.match(/\bcon\s+(?:(?:un(?:a)?|el)\s+)?(?:emoji\s+(?:de\s+)?)?(.+)$/iu)?.[1]?.trim();
   const emojis={'corazon':'❤️','pulgar arriba':'👍','me gusta':'👍','risa':'😂','emoji':'👍'};
   const emoji=requested?(emojis[normalize(requested)]||requested):'👍';
   return {type:'reaction',emoji,current:/\b(?:a|en)\s+este\s+mensaje\b/i.test(rest)};
 }
 if(/^[¿¡]?\s*(?:(?:puedes|podrias|quiero que)\s+)?(?:borra(?:r|s)?|elimina(?:r|s)?|elimine(?:s)?|retira(?:r|s)?)\s+(?:tu|este|ese|el)\s+mensaje(?:\s+para todos)?[.!?]?$/i.test(n))return {type:'recall'};
 const edit=text.match(/^(?:edita|corrige|cambia)\s+(?:tu|este|ese)\s+mensaje\s*(?::|por|a)\s*([\s\S]+)$/i);
 if(edit)return {type:'edit',text:clean(edit[1])};
 const card=text.match(/^(?:comparte|env[ií]a|manda)\s+(?:una\s+)?(?:tarjeta\s+de\s+)?contacto\s+(.+)$/i);
 if(card){const [name,number]=card[1].split('|').map(clean);return {type:'contact',name,number};}
 if(/^[¿¡]?(?:(?:puedes|podrias|quiero que)\s+)?(?:pidele|pide|solicita|pideles)\s+(?:(?:la|el)\s+)?(?:autorizacion|verificacion|permiso|confirmacion)(?:\s+a\s+[\p{L}\p{M} .'-]{1,80})?[.!? ]*$/u.test(n))return {type:'contact-request-followup'};
 const request=text.match(/^[¿¡]?\s*(?:(?:puedes|podr[ií]as|quiero que|necesito que|me gustar[ií]a que)\s+)?(?:p[aá]same|dame|env[ií]ame|comp[aá]rteme|comparte|manda|env[ií]a|me\s+(?:env[ií]es|pases|compartas|des|mandes|facilites))\s+(?:(?:el|la)\s+)?(?:contacto|n[uú]mero)(?:\s+contacto)?\s+de\s+(.+)$/iu);
 if(request){
   const [name,...why]=request[1].replace(/[?!.]+$/,'').split(/\s+por(?:que)?\s+/i);
   return {type:'contact-request',name:clean(name),reason:clean(why.join(' por '))};
 }
 if(/^(?:muestra|lee|dime|consulta|verifica)\s+(?:la\s+)?ubicacion(?:\s+(?:citada|que te comparti|exacta))?[.!?]?$/i.test(n))return {type:'location'};
 return null;
}
function quoteInfo(message){
 const m=unwrapMessage(message?.message);
 return m?.extendedTextMessage?.contextInfo || m?.imageMessage?.contextInfo || m?.videoMessage?.contextInfo || m?.documentMessage?.contextInfo || m?.audioMessage?.contextInfo || null;
}
function emojiOne(value){
 if(typeof value!=='string'||value.length>24)return false;
 const segments=[...new Intl.Segmenter('es',{granularity:'grapheme'}).segment(value)];
 return segments.length===1 && /[\p{Extended_Pictographic}\p{Emoji_Presentation}\u20e3]/u.test(value);
}
function actionLimiter(now=()=>Date.now()){
 const recent=new Map();let global=[];
 return (jid)=>{
   const t=now();global=global.filter(x=>t-x<60_000);
   if(global.length>=6 || (recent.has(jid)&&t-recent.get(jid)<10_000))return false;
   recent.set(jid,t);global.push(t);
   if(recent.size>256)recent.delete(recent.keys().next().value);
   return true;
 };
}
const limit=actionLimiter();
const autoReact=new Map();
function safeCard(name,number){
 const n=String(number||'').replace(/[+\s()-]/g,'');
 if(!/^\d{8,15}$/.test(n)||!name||name.length>80||/[\r\n:;\\]/.test(name))return null;
 return {displayName:name,contacts:[{vcard:'BEGIN:VCARD\nVERSION:3.0\nFN:'+name+'\nTEL;type=CELL;waid='+n+':+'+n+'\nEND:VCARD'}]};
}
async function executeAction({action,chatId,message,sock,owner=false,canRecall=()=>false,enabled=async()=>true,reply,allow=limit,registerSent=()=>{},notifyOwner=async()=>false,adminAuthorized=false,sendAction=null}){
 if(!action||(!privateChat(chatId)&&!(adminAuthorized&&owner&&message?.key?.fromMe&&/^\d+(?:-\d+)?@g\.us$/.test(chatId))))return false;
 const quote=quoteInfo(message);
 const own=[sock?.user?.id,sock?.user?.lid].filter(Boolean).map(bare);
 const self=own.includes(bare(chatId))||adminAuthorized;
 if(action.type==='contact-request'){await reply('Para proteger los datos de otras personas, el propietario debe autorizar y compartir ese contacto en este chat.');return true;}
 if(action.type==='location'){
   // No se inspecciona la ubicación de terceros ni se consulta un proveedor externo.
   if(!owner||!self||!await enabled()){await reply('Por privacidad solo puedo mostrar una ubicación estática citada en el chat privado del propietario.');return true;}
   const pin=quote?.quotedMessage?.locationMessage;
   if(adminAuthorized&&quote?.participant&&!own.includes(bare(quote.participant))){await reply('Solo puedo consultar una ubicación citada que compartiste tú.');return true;}
   if(!pin){await reply('Cita una ubicación estática que hayas compartido en tu chat personal. No rastreo ubicaciones en tiempo real.');return true;}
   const lat=Number(pin.degreesLatitude),lon=Number(pin.degreesLongitude);
   if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180){await reply('No pude validar esa ubicación.');return true;}
   await reply('Ubicación compartida: '+lat.toFixed(6)+', '+lon.toFixed(6)+'\nhttps://www.openstreetmap.org/?mlat='+lat+'&mlon='+lon+'#map=17/'+lat+'/'+lon);
   return true;
 }
 if(!await enabled())return true;
 const fail=async()=>reply('No pude confirmar esa acción en WhatsApp. No la repetiré automáticamente.');
 let content;
 if(action.type==='poll'){
   const q=action.question;
   const options=[...new Set(action.options.map(clean))];
   if(!q||q.length>200||options.length<2||options.length>6||options.some(x=>x.length>60)){
      await reply('Indica una pregunta y entre dos y seis opciones. Por ejemplo: «crea una encuesta de qué prefieres, gato o perro».');return true;
   }
   content={poll:{name:q,values:options,selectableCount:1}};
 }else if(action.type==='reaction'){
   if(!emojiOne(action.emoji)){await reply('Indica exactamente un emoji para reaccionar.');return true;}
   let key;
   if(quote?.stanzaId&&quote.quotedMessage){
    const fromMe=own.includes(bare(quote.participant))||await canRecall(chatId,quote.stanzaId);
    key={remoteJid:chatId,id:quote.stanzaId,fromMe,...(adminAuthorized&&quote.participant?{participant:quote.participant}:{})};
   }else if(action.current&&message?.key?.id&&message.key.remoteJid===chatId){
    key={...message.key,remoteJid:chatId};
   }else{await reply('Cita el mensaje o medio al que quieres reaccionar, o escribe «reacciona a este mensaje».');return true;}
   // La acción nativa no genera una respuesta textual tras el envío correcto.
   content={react:{text:action.emoji,key}};
 }else if(action.type==='recall'||action.type==='edit'){
   if(!owner){await reply('Solo el propietario puede retirar o editar mensajes de Nexus.');return true;}
   if(!quote?.stanzaId||!await canRecall(chatId,quote.stanzaId,action.type)){await reply('Cita un mensaje de texto reciente que Nexus haya enviado en este chat. No retiro ni edito mensajes personales o ajenos.');return true;}
   const key={remoteJid:chatId,id:quote.stanzaId,fromMe:true};
   if(action.type==='recall')content={delete:key};
   else{
     if(!action.text||action.text.length>4000){await reply('Indica el nuevo texto, con hasta 4000 caracteres.');return true;}
     content={text:formatWhatsAppText(cleanOutput('*Nexus* '+action.text)),edit:key};
   }
 }else if(action.type==='contact'){
   await reply('Comparte contactos únicamente desde tu chat personal, con destinatario concreto y una confirmación citada.');
   return true;
 }else return false;
 if(!allow(chatId)){await reply('Espera un momento antes de solicitar otra acción.');return true;}
 if(!await enabled())return true;
 try{
   const sent=sendAction?await sendAction(content):await sock.sendMessage(chatId,content);
   if(!sent?.key?.id){await fail();return true;}
   if(action.type==='recall'||action.type==='edit'){
     const old=quote.quotedMessage?.conversation||quote.quotedMessage?.extendedTextMessage?.text||'(contenido multimedia)';
     await notifyOwner(sock,{action:action.type==='recall'?'Retirada para todos':'Edición',reason:'Petición explícita del propietario',id:quote.stanzaId,text:old});

   }else if(action.type==='poll'||action.type==='contact')registerSent(chatId,sent.key.id,action.type);

   return true;
 }catch{await fail();return true;}
}
async function maybeReact({chatId,message,sock,text,enabled=async()=>true,now=Date.now(),allow=limit}){
 if(!privateChat(chatId)||message?.key?.fromMe||!message?.key?.id)return false;
 // Reacción positiva muy ocasional, solo a un agradecimiento claro, sin contenido sensible.
 if(!/^(?:muchas\s+)?gracias(?:\s+(?:nexus|por tu ayuda|por la ayuda))?[!. ]*$/i.test(clean(text)))return false;
 const prev=autoReact.get(chatId)||{count:0,last:0};
 const count=prev.count+1;autoReact.delete(chatId);autoReact.set(chatId,{count,last:prev.last});
 if(autoReact.size>256)autoReact.delete(autoReact.keys().next().value);
 if(count%4!==0||now-prev.last<30*60_000||!await enabled()||!allow(chatId))return false;
 autoReact.set(chatId,{count,last:now});
 try{
   await sock.sendMessage(chatId,{react:{text:'👍',key:message.key}});return true;
 }catch{return false;}
}
module.exports={parseAction,executeAction,maybeReact,emojiOne,actionLimiter,safeCard};
