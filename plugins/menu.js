const { STICKER_LIMIT_TEXT } = require('../utils/rateLimit');
const { getSetting, stickerSeconds } = require('../config/settings');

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
];

const LINK_MENU = [
  '› *#s <link>*',
  '   TikTok o reel con sonido automático si hay audio disponible.',
  '› *#s <link> completo*',
  '   Imagen o video sin recortar.',
  '› *#s <link> "Hola"*',
  '   Añade texto al sticker.',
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
  '   Responde al sticker y después al audio con #s-audio en ambos mensajes.',
  '› *#sr*',
  '   Responde al sticker y luego al mensaje con #sr en ambos pasos.',
  '› *#s-name "paquete" "autor"*',
  '   Cambiar nombre y autor.',
];

const handler = async (message, sock, reply, isGroup, body, owner = false) => {
  const lines = [
    ...CREATE_MENU,
    ...(owner || getSetting('links') !== false ? LINK_MENU : ['_Stickers desde enlaces desactivados._', '']),
    ...(isGroup ? ['_Edición y conversión disponibles en chats privados._'] : EDIT_MENU),
    '',
    '*ⓘ ¿Cómo usarlo?*',
    'Envía el comando junto a una foto o video, o responde al archivo con el comando correspondiente.',
    '',
    ...(getSetting('rateLimit') ? [`_Stickers por persona: ${STICKER_LIMIT_TEXT} entre todos los chats._`] : []),
    `_Duración máxima del sticker de video: ${stickerSeconds(owner)} s._`,
    '',
    '*Nexus*',
  ];
  await reply(lines.join('\n'));
};

module.exports = { command: '#menu', aliases: ['#comandos'], handler };
