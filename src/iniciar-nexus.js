// =====================================================
// ARRANQUE PRINCIPAL DE NEXUS AI
// =====================================================
// Este archivo inicia:
// - Logs de consola.
// - Monitor automático de tokens/cuota.
// - Bot de WhatsApp.
// =====================================================

import { CONFIG } from './configuracion.js';
import { log } from './modulos/consola.js';
import { iniciarBotWhatsApp } from './modulos/whatsapp-bot.js';
import { iniciarMonitorDeTokens } from './modulos/inteligencia.js';
import { iniciarFirebase } from './modulos/firebase.js';
import { instalarFiltroErroresSesion, esErrorSesionBaileys } from './modulos/sesion-baileys.js';


instalarFiltroErroresSesion();
process.on('unhandledRejection', (error) => {
  if (esErrorSesionBaileys(error)) return;
  log.error('Unhandled rejection:', error);
});
process.on('uncaughtException', (error) => {
  if (esErrorSesionBaileys(error)) return;
  log.error('Uncaught exception:', error);
});

log.ok(`Iniciando ${CONFIG.nombreBot}`);
log.info('Modo HidenCloud: solo consola + WhatsApp. Sin localhost.');
log.info(`APIs: ${CONFIG.ordenApis.join(' > ')}`);
log.info(`Ahorro de tokens: ${CONFIG.ahorroTokens.activado ? 'activado' : 'desactivado'}. Máximo respuesta: ${CONFIG.ahorroTokens.maxTokensRespuesta} tokens.`);
log.info(`Grupos: ${CONFIG.blacklist.ignorarTodosLosGrupos ? 'todos ignorados' : 'permitidos con blacklist por nombre/JID'}`);
log.info(`Comandos owner: ${CONFIG.comandos.activar} | ${CONFIG.comandos.desactivar} | ${CONFIG.comandos.estado}`);
log.info(`TTS: ${CONFIG.tts.activado ? 'activo' : 'apagado'} | Conversación normal de IA`);
log.info('El QR aparecerá aquí si la sesión no está vinculada.');

iniciarFirebase();
iniciarMonitorDeTokens();
await iniciarBotWhatsApp();
