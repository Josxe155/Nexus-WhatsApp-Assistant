'use strict';

const attempted = new WeakMap();
const queues = new WeakMap();
const failedStates = new Set();
const LABELS = Object.freeze({
  on: '🟢 Nexus Assistant activado',
  off: '🔴 Nexus Assistant desactivado',
});

async function performUpdate(sock, state, logger, force) {
  const previous = attempted.get(sock);
  // Una transición fallida no se reintenta en cada reconexión; un comando explícito
  // (#on/#off) sí puede forzar un único nuevo intento para el estado solicitado.
  if (previous?.state === state && (previous.ok || !force)) return previous.ok;
  if (!force && failedStates.has(state)) return false;

  // Registrar antes de llamar evita reintentos por eventos repetidos o reconexiones.
  attempted.set(sock, { state, ok: false });
  try {
    await sock.updateProfileStatus(LABELS[state]);
    attempted.set(sock, { state, ok: true });
    failedStates.delete(state);
    return true;
  } catch (error) {
    failedStates.add(state);
    logger.warn?.(`[profileStatus] No se pudo actualizar la biografía: ${error.message}`);
    return false;
  }
}

/**
 * Actualiza la biografía una vez por transición y socket. Las transiciones se serializan
 * para que una sincronización antigua no sobrescriba un #on/#off más reciente.
 * Si falla, no hay reintento automático en cada reconexión.
 */
function updateAssistantProfileStatus(sock, enabled, logger = console, force = false) {
  if (!sock || typeof sock.updateProfileStatus !== 'function') return Promise.resolve(false);
  const state = enabled ? 'on' : 'off';
  const previous = queues.get(sock) || Promise.resolve();
  const current = previous.catch(() => false).then(() => performUpdate(sock, state, logger, force));
  queues.set(sock, current);
  current.then(
    () => { if (queues.get(sock) === current) queues.delete(sock); },
    () => { if (queues.get(sock) === current) queues.delete(sock); },
  );
  return current;
}

async function readAssistantProfileStatus(sock) {
  const jid=String(sock?.user?.id||'').replace(/:\d+@/,'@');
  if(!/^[0-9]+@(?:s\.whatsapp\.net|lid)$/.test(jid)||typeof sock?.fetchStatus!=='function')return {available:false};
  try{
    const result=await sock.fetchStatus(jid);
    const entry=Array.isArray(result)?result.find(x=>x?.id===jid)||result[0]:result;
    const status=typeof entry?.status==='string'?entry.status:entry?.status?.status;
    if(typeof status==='string')return {available:true,status};
    if(status===null)return {available:true,status:''};
    return {available:false};
  }catch{return {available:false};}
}
module.exports = { updateAssistantProfileStatus, readAssistantProfileStatus, LABELS };
