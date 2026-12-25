'use strict';
// El enlace de invitación nunca se usa. El propietario vincula un grupo vacío desde su sesión.
const GROUP=/^\d+(?:-\d+)?@g\.us$/;
const bare=x=>String(x||'').replace(/:\d+@/,'@');
const PATH='nexus/admin/privateGroup';
function createAdminGroup({getDb,logger=console}){
 const sockets=new WeakMap();
 function attach(sock){if(typeof sock?.groupMetadata==='function')sockets.set(sock,sock.groupMetadata.bind(sock));}
 function own(sock){return new Set([sock?.user?.id,sock?.user?.lid,sock?.user?.phoneNumber].filter(Boolean).map(bare));}
 function isSelf(sock,jid){return own(sock).has(bare(jid));}
 async function alone(sock,jid){
  if(!GROUP.test(String(jid||''))||!sockets.has(sock))return false;
  try{
   const metadata=await sockets.get(sock)(jid);
   const p=metadata?.participants;
   return metadata?.id===jid&&Array.isArray(p)&&p.length===1&&[p[0]?.id,p[0]?.lid,p[0]?.phoneNumber].filter(Boolean).some(x=>isSelf(sock,x));
  }catch{return false;}
 }
 async function configured(){const snap=await (await getDb()).ref(PATH).get();const jid=snap.val();return GROUP.test(String(jid||''))?jid:null;}
 async function destination(sock){
  try{const jid=await configured();return jid&&await alone(sock,jid)?jid:null;}
  catch{return null;}
 }
 async function authorized(sock,jid){return !!jid&&await destination(sock)===jid;}
 async function register(sock,message){
  const jid=message?.key?.remoteJid;
  if(!message?.key?.fromMe||!await alone(sock,jid))return false;
  try{
   const ref=(await getDb()).ref(PATH);
   const result=await ref.transaction(old=>!old||old===jid?jid:undefined);
   if(!result?.committed)return false;
   logger.info?.('[NWA] Grupo privado de administración vinculado.');
   return true;
  }catch{return false;}
 }
 async function send(sock,content,expected=null,options){
  const jid=await destination(sock);
  if(!jid||(expected&&expected!==jid))throw new Error('Grupo administrativo no verificado.');
  const sent=await sock.sendMessage(jid,content,options);
  if(!sent?.key?.id)throw new Error('Envío sin confirmación.');
  return sent;
 }
 return {attach,isSelf,alone,configured,destination,authorized,register,send};
}
module.exports={createAdminGroup,GROUP};
