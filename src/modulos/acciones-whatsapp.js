// =====================================================
// ACCIONES CONTROLADAS DE WHATSAPP
// =====================================================
// Funciones limitadas para que Nexus actúe como asistente sin reemplazar a propietario.
// No envía fotos, imágenes ni documentos.
// =====================================================

import { CONFIG } from '../configuracion.js';
import { log } from './consola.js';

function limpiar(texto = '') {
  return String(texto || '').replace(/\s+/g, ' ').trim();
}

function lower(texto = '') {
  return limpiar(texto).toLowerCase();
}

function esOwnerMsg(msg = null, jid = '') {
  if (msg?.key?.fromMe) return true;
  const candidatos = [jid, msg?.key?.participant, msg?.participant, msg?.participantPn].filter(Boolean);
  const numeros = candidatos.map((item) => String(item).split('@')[0].replace(/\D/g, ''));
  return numeros.includes(CONFIG.owner_id) ||
    (CONFIG.owner_lid && numeros.includes(String(CONFIG.owner_lid).replace(/\D/g, ''))) ||
    (CONFIG.owner_jids || []).some((ownerJid) => candidatos.includes(ownerJid));
}

export function usuarioQuiereHablarConOwner(texto = '') {
  const t = lower(texto);
  if (!t) return false;

  const nombres = [
    CONFIG.dueno?.nombreParaMostrar,
    CONFIG.dueno?.nombrePrincipal,
    CONFIG.dueno?.nombreCompleto,
    ...(CONFIG.dueno?.nombresAlternativos || []),
    'mi ñaño', 'mi nano', 'tu ñaño', 'tu nano', 'el dueño'
  ].filter(Boolean).map((n) => lower(n));

  const pideHablar = [
    'quiero hablar con', 'puedo hablar con', 'necesito hablar con', 'dile a',
    'pasame con', 'pásame con', 'esta propietario', 'está propietario', 'esta el propietario', 'está el propietario',
    'esta el dueño', 'está el dueño'
  ].some((p) => t.includes(p));

  return pideHablar && nombres.some((nombre) => t.includes(nombre));
}

export function respuestaOwnerNoDisponible() {
  const nombre = CONFIG.dueno?.nombreParaMostrar || 'propietario';
  return `${nombre} no está disponible para responder personalmente ahora mismo, pero tranquilo, cuando esté activo revisará tu mensaje y te escribirá apenas pueda. 🙌`;
}

function parseEncuesta(texto = '') {
  const original = limpiar(texto);
  const t = lower(original);
  if (!/(crea|crear|haz|hacer|manda|enviar).{0,20}encuesta|encuesta de|encuesta sobre/.test(t)) return null;

  const partes = original.split('|').map((p) => limpiar(p)).filter(Boolean);
  if (partes.length >= 3) {
    const pregunta = partes[0].replace(/^(?:nexus\s*)?(?:crea|crear|haz|hacer|manda|enviar)?\s*(?:una\s*)?encuesta\s*(?:de|sobre|:)?\s*/i, '').trim() || 'Encuesta';
    return { pregunta, opciones: partes.slice(1, 13) };
  }

  let pregunta = original
    .replace(/^(?:nexus\s*)?(?:oye\s*)?(?:propietario\s*,?\s*)?(?:crea|crear|haz|hacer|manda|enviar)?\s*(?:una\s*)?encuesta\s*(?:de|sobre|para|:)?\s*/i, '')
    .trim();

  if (!pregunta) pregunta = '¿Qué opción prefieren?';
  if (!/[¿?]$/.test(pregunta)) pregunta = `¿${pregunta.replace(/^que\s+/i, 'qué ')}?`;

  let opciones = ['Sí', 'No'];
  if (/qu[ií]en va|quienes van|qui[eé]n ir[aá]|reuni[oó]n|mañana/.test(t)) {
    opciones = ['Yo voy', 'No puedo', 'Tal vez'];
  }

  return { pregunta: pregunta.slice(0, 255), opciones };
}

async function enviarEncuesta(sock, jid, datos) {
  await sock.sendMessage(jid, {
    poll: {
      name: datos.pregunta,
      values: datos.opciones.slice(0, 12),
      selectableCount: 1
    }
  });
}

function buscarContacto(texto = '') {
  const t = lower(texto);
  if (!/(env[ií]a|manda|pas[aá]|comparte).{0,25}contacto|contacto de/.test(t)) return null;

  const contactos = CONFIG.contactosPermitidos || [];
  const pedido = t
    .replace(/.*(?:contacto de|contacto|n[uú]mero de|numero de)\s+/i, '')
    .trim();

  return contactos.find((c) => {
    const alias = [c.nombre, ...(c.alias || [])].filter(Boolean).map((v) => lower(v));
    return alias.some((a) => pedido.includes(a) || t.includes(a));
  }) || { noEncontrado: true, pedido };
}

async function enviarContacto(sock, jid, contacto) {
  const nombre = contacto.nombre || contacto.numero;
  const numero = String(contacto.numero || '').replace(/\D/g, '');
  if (!numero) throw new Error('Contacto sin número válido');

  const vcard = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${nombre}`,
    `TEL;type=CELL;waid=${numero}:${numero}`,
    'END:VCARD'
  ].join('\n');

  await sock.sendMessage(jid, {
    contacts: {
      displayName: nombre,
      contacts: [{ vcard }]
    }
  });
}

function parseCambioBio(texto = '') {
  const original = limpiar(texto);
  const t = lower(original);
  if (!/(cambia|actualiza|pon).{0,20}(info|bio|informaci[oó]n del perfil|estado del perfil)/.test(t)) return null;

  const match = original.match(/(?:a|como|que diga|:)[\s"“”'‘’]*(.+?)["“”'‘’]*$/i);
  const bio = limpiar(match?.[1] || '');
  if (!bio) return null;
  return bio.slice(0, 139);
}

function parseEvento(texto = '') {
  const original = limpiar(texto);
  const t = lower(original);
  if (!/(crea|crear|haz|hacer|agenda).{0,25}evento|evento para/.test(t)) return null;

  const descripcion = original
    .replace(/^(?:nexus\s*)?(?:crea|crear|haz|hacer|agenda)?\s*(?:un\s*)?evento\s*(?:para|de|:)?\s*/i, '')
    .trim() || 'Evento';

  return {
    titulo: descripcion.slice(0, 120),
    texto: `📅 *Evento registrado*\n\n${descripcion}\n\nLo dejo anotado aquí para que propietario lo revise.`
  };
}

export async function manejarAccionEspecial(sock, jid, msg, texto = '') {
  if (!CONFIG.accionesWhatsapp?.activadas) return false;
  const t = limpiar(texto);
  if (!t) return false;

  if (CONFIG.accionesWhatsapp.encuestas) {
    const encuesta = parseEncuesta(t);
    if (encuesta) {
      try {
        await enviarEncuesta(sock, jid, encuesta);
        log.ok(`Encuesta creada en ${jid}`);
      } catch (error) {
        log.warn(`No se pudo crear encuesta real. Enviando fallback de texto: ${error.message}`);
        await sock.sendMessage(jid, {
          text: `📊 *${encuesta.pregunta}*\n\n${encuesta.opciones.map((o, i) => `${i + 1}. ${o}`).join('\n')}`
        }, { quoted: msg });
      }
      return true;
    }
  }

  if (CONFIG.accionesWhatsapp.contactos) {
    const contacto = buscarContacto(t);
    if (contacto) {
      if (contacto.noEncontrado) {
        await sock.sendMessage(jid, { text: 'No tengo ese contacto guardado para enviarlo con seguridad. 🙌' }, { quoted: msg });
        return true;
      }
      try {
        await enviarContacto(sock, jid, contacto);
      } catch (error) {
        log.warn(`No se pudo enviar contacto: ${error.message}`);
        await sock.sendMessage(jid, { text: 'No pude enviar ese contacto ahora mismo.' }, { quoted: msg });
      }
      return true;
    }
  }

  if (CONFIG.accionesWhatsapp.bioPerfil) {
    const bio = parseCambioBio(t);
    if (bio) {
      if (!esOwnerMsg(msg, jid)) return false;
      try {
        await sock.updateProfileStatus(bio);
        await sock.sendMessage(jid, { text: `Listo, actualicé la info del perfil: ${bio}` }, { quoted: msg });
      } catch (error) {
        log.warn(`No se pudo actualizar info del perfil: ${error.message}`);
        await sock.sendMessage(jid, { text: 'No pude actualizar la info del perfil ahora mismo.' }, { quoted: msg });
      }
      return true;
    }
  }

  if (CONFIG.accionesWhatsapp.eventos) {
    const evento = parseEvento(t);
    if (evento) {
      await sock.sendMessage(jid, { text: evento.texto }, { quoted: msg });
      return true;
    }
  }

  return false;
}
