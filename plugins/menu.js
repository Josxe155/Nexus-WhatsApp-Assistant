const { stickerSeconds } = require('../config/settings');

const CREATE_MENU = [
  '╭─「 *MENÚ DE COMANDOS* 」',
  '╰─ _Stickers_',
  '',
  '*CREAR STICKERS*',
  '',
  '› *#sticker*',
  '   Archivo de WhatsApp a sticker sin sonido.',
  '› *#sticker "hola"*',
  '   Sticker con texto inferior.',
  '› *#s+a*',
  '   Envía o cita un video de WhatsApp con sonido.',
  '› *#s <link>*',
  '   TikTok o reel con sonido automático si hay audio disponible.',
  '› *#s <link> completo*',
  '   Imagen o video sin recortar.',
  '',
  '_Enlaces compatibles:_ videos públicos de TikTok (incluidos enlaces cortos), publicaciones y reels públicos de Instagram o enlaces HTTPS directos a JPG, PNG y WebP estáticos (8 MiB).',
  '',
];

const EDIT_MENU = [
  '*EDITAR Y CONVERTIR*',
  '',
  '› *#toimg*',
  '   Sticker a imagen.',
  '› *#tomp4*',
  '   Sticker animado a video.',
  '› *#cmp3*',
  '   Video a MP3.',
  '› *#recortar*',
  '   Video en formato 1:1.',
  '   Modos: `barras` y `blur`.',
  '› *#s-audio*',
  '   Agregar o cambiar el sonido de un sticker.',
  '› *#sr*',
  '   Reaccionar a un mensaje con un sticker.',
  '› *#s-name "paquete" "autor"*',
  '   Cambiar nombre y autor.',
];

const handler = async (message, sock, reply, isGroup, body, owner = false) => {
  const lines = [
    ...CREATE_MENU,
    ...(isGroup ? ['_Edición y conversión disponibles en chats privados._'] : EDIT_MENU),
    '',
    '*ⓘ ¿Cómo usarlo?*',
    'Envía el comando junto a una foto o video, o responde al archivo con el comando correspondiente.',
    '',
    `_Duración máxima del sticker de video: ${stickerSeconds(owner)} s._`,
    '',
    '*Nexus*',
  ];
  await reply(lines.join('\n'));
};

module.exports = { command: '#menu', aliases: ['#comandos'], handler };
