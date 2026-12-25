// =====================================================
// LOGS PRIVADOS POR WHATSAPP
// =====================================================
// Este módulo manda avisos IMPORTANTES al owner_id.
// Además puede enviar un resumen periódico cada 90 minutos para no saturar.
// =====================================================

import { CONFIG } from '../configuracion.js';
import { estado } from './estado.js';
import { log } from './consola.js';

let sockActual = null;
let monitorLogsActivo = false;

function jidOwner() {
  return `${CONFIG.owner_id}@s.whatsapp.net`;
}

function logsActivados() {
  return CONFIG.logsWhatsapp?.activados === true && CONFIG.owner_id && CONFIG.owner_id !== '000000000000';
}

function resumenEstado() {
  return (
    `📊 *Registro Nexus*\n\n` +
    `Estado: ${estado.iaActiva ? 'activo ✅' : 'apagado ❌'}\n` +
    `Recibidos: ${estado.estadisticas?.recibidos || 0}\n` +
    `Respondidos: ${estado.estadisticas?.respondidos || 0}\n` +
    `Errores: ${estado.estadisticas?.errores || 0}\n` +
    `Última API: ${estado.estadisticas?.ultimaApi || 'ninguna'}\n` +
    `Último mensaje: ${estado.estadisticas?.ultimoMensajeEn || 'sin datos'}`
  );
}

export function registrarSockParaLogs(sock) {
  sockActual = sock;
}

export async function enviarLogOwner(texto) {
  if (!logsActivados() || !sockActual) return;

  try {
    await sockActual.sendMessage(jidOwner(), { text: texto });
  } catch (error) {
    log.warn(`No pude enviar log privado al owner: ${error.message}`);
  }
}

export function iniciarLogsPeriodicos() {
  if (monitorLogsActivo) return;
  if (!logsActivados() || !CONFIG.logsWhatsapp?.resumenPeriodico) return;

  monitorLogsActivo = true;
  const intervalo = CONFIG.logsWhatsapp.intervaloResumenMs || 90 * 60 * 1000;

  setInterval(() => {
    enviarLogOwner(resumenEstado()).catch((error) => {
      log.warn(`No pude enviar registro periódico: ${error.message}`);
    });
  }, intervalo);

  log.ok(`Registros periódicos activos cada ${Math.round(intervalo / 60000)} minutos.`);
}
