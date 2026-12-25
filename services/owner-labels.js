'use strict';
const {unwrapMessage}=require('../utils/common');
const bare=value=>String(value||'').replace(/:\d+@/,'@');
const jidPattern=/^\d+@(?:lid|s\.whatsapp\.net)$/;
const namePattern=/^[\p{L}\p{M}\p{N} .,'’()_-]{1,80}$/u;
function parseLabel(body,message,sock,canRecall=()=>false){
 const input=String(body||'').trim();
 if(!/^#etiqueta(?:\s|$)/i.test(input))return null;
 const argument=input.replace(/^#etiqueta\s*/i,'').trim();
 const explicit=argument.match(/^(\d+@(?:lid|s\.whatsapp\.net))\s*\|\s*(.+)$/iu);
 if(explicit)return namePattern.test(explicit[2].trim())?{jid:bare(explicit[1]),label:explicit[2].trim()}:null;
 if(!namePattern.test(argument))return null;
 const ctx=unwrapMessage(message?.message)?.extendedTextMessage?.contextInfo;
 if(!ctx?.stanzaId||!ctx.quotedMessage)return null;
 const own=[sock?.user?.id,sock?.user?.lid].filter(Boolean).map(bare);
 // Una cita que pertenece a la cuenta vinculada, y se ajusta al formato del registro.
 if(!canRecall(message?.key?.remoteJid,ctx.stanzaId)&&!own.includes(bare(ctx.participant)))return null;
 const text=ctx.quotedMessage.conversation||ctx.quotedMessage.extendedTextMessage?.text||'';
 if(!/^📩 \*Recado para ti\*\nDe: /u.test(text))return null;
 const line=text.split('\n')[1];
 const match=line.match(/^De: (?:[^\r\n]+ \()?([0-9]+@(?:lid|s\.whatsapp\.net))\)?$/u);
 return match&&jidPattern.test(match[1])?{jid:match[1],label:argument}:null;
}
module.exports={parseLabel,jidPattern,namePattern};
