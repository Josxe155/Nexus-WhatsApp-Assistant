// =====================================================
// PROTECCIÓN DE SESIÓN BAILEYS
// =====================================================
// Evita que errores conocidos de descifrado Signal/Bad MAC saturen la consola
// o tumben el proceso. No borra credenciales ni cierra sesión.
// =====================================================

import { log } from './consola.js';

let filtroInstalado = false;
let ultimoAvisoBadMac = 0;
let contadorBadMac = 0;

function textoError(error) {
  return [
    error?.message,
    error?.stack,
    typeof error === 'string' ? error : '',
    JSON.stringify(error?.data || {})
  ].filter(Boolean).join(' ');
}

export function esErrorSesionBaileys(error) {
  const texto = textoError(error).toLowerCase();
  return texto.includes('bad mac') ||
    texto.includes('failed to decrypt message with any known session') ||
    texto.includes('session error') ||
    texto.includes('no matching sessions found for message');
}

function avisarBadMacLimitado(error) {
  contadorBadMac += 1;
  const ahora = Date.now();
  if (ahora - ultimoAvisoBadMac < 5 * 60 * 1000) return;

  ultimoAvisoBadMac = ahora;
  log.warn(
    `Baileys no pudo descifrar algunos mensajes (${contadorBadMac} eventos Bad MAC). ` +
    'Normalmente es sesión desincronizada, mensajes viejos o dos instancias usando la misma cuenta. ' +
    'Nexus seguirá funcionando con mensajes nuevos.'
  );

  const detalle = String(error?.message || '').slice(0, 180);
  if (detalle) log.warn(`Detalle Bad MAC: ${detalle}`);
}

export function instalarFiltroErroresSesion() {
  if (filtroInstalado) return;
  filtroInstalado = true;

  process.on('unhandledRejection', (error) => {
    if (esErrorSesionBaileys(error)) {
      avisarBadMacLimitado(error);
      return;
    }
  });

  process.on('uncaughtException', (error) => {
    if (esErrorSesionBaileys(error)) {
      avisarBadMacLimitado(error);
      return;
    }
  });
}
