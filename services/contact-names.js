'use strict';
// La conexión ya recibe metadatos de contactos durante la sincronización normal.
// Conservamos únicamente alias mínimos en RAM; no consultamos ni exportamos la agenda.
const bare=j=>String(j||'').replace(/:\d+@/,'@');
const valid=j=>/^\d+@(?:lid|s\.whatsapp\.net)$/.test(j);
function cleanName(value){
 if(typeof value!=='string')return null;
 const name=value.replace(/[\x00-\x1f\x7f]/g,' ').replace(/[*_~`]/g,'').trim().slice(0,80);
 return name||null;
}
function createContactNames({max=512}={}){
 const names=new Map();
 function observe(contacts){
  if(!Array.isArray(contacts))return;
  for(const c of contacts){
   if(!c||!Object.hasOwn(c,'name'))continue; // notify/pushName no significa nombre guardado.
   const name=cleanName(c.name);
   const phone=typeof c.phoneNumber==='string'&&/^\+?[1-9]\d{6,14}$/.test(c.phoneNumber)
      ? c.phoneNumber.replace(/^\+/, '')+'@s.whatsapp.net' : c.phoneNumber;
   const ids=[...new Set([c.id,c.lid,phone].map(bare).filter(valid))];
   for(const id of ids){
    names.delete(id);
    if(name)names.set(id,{name,ids});
    if(names.size>max)names.delete(names.keys().next().value);
   }
  }
 }
 function lookup(...ids){for(const id of ids.map(bare))if(valid(id)&&names.has(id))return names.get(id).name;return null;}
 function relatedIds(...ids){
  const validIds=ids.map(bare).filter(valid);
  return [...new Set(validIds.flatMap(id=>[id,...(names.get(id)?.ids||[])]))];
 }
 return {observe,lookup,relatedIds,knownIds:()=>[...names.keys()]};
}
module.exports={createContactNames,cleanName};
