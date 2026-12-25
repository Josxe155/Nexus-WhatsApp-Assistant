'use strict';
// Solo una invocación escrita al inicio; no una mención accidental en medio de una charla.
const PREFIX=/^[\s\u200b\u200e\u200f\ufeff]*[@＠]nexus(?=$|[\s,.:;!?¿¡\u200b\u200e\u200f\ufeff])/i;
function isNexusMention(text){return PREFIX.test(String(text||''));}
function stripNexusMention(text){
 let s=String(text||'');
 while(isNexusMention(s))s=s.replace(PREFIX,'').replace(/^[\s,.:;!?¿¡\u200b\u200e\u200f\ufeff]+/,'');
 return s.trim();
}
module.exports={isNexusMention,stripNexusMention};
