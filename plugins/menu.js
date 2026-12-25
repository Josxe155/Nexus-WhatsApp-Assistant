const { stickerSeconds } = require('../config/settings');

const USER_MENU = [
  '╭─「 *NEXUS ASSISTANT* 」',
  '╰─ _Menú de comandos_',
  '',
  '*CREAR STICKERS*',
  '',
  '› *#s*',
  '   Imagen o video a sticker.',
  '› *#s "hola"*',
  '   Sticker con texto inferior.',
  '› *#s+a*',
  '   Sticker de video con sonido.',
  '› *#s <link>*',
  '   Sticker desde un enlace.',
  '› *#s <link> completo*',
  '   Video sin recortar.',
  '',
  '_Enlaces compatibles:_ publicaciones y reels públicos de Instagram.',
  '',
  '*INTELIGENCIA ARTIFICIAL · PRIVADOS*',
  '',
  '› *@Nexus <mensaje>*',
  '   Consulta manual, incluso con el modo automático apagado.',
  '› *#chat <mensaje>* · *#ayuda*',
  '   Conversación y herramientas de IA.',
  '› “Genera una imagen de…”',
  '   Crear una imagen gratuita, sin hashtag.',
  '› *#estado* · *#voz* · *#privacidad*',
  '   Consultar modo activo, memoria y silencio.',
  '› *#actividad* · *#quien* · *#recado*',
  '   Consultar al propietario o dejarle un recado.',
  '› *#resumir* · *#explicar* · *#traducir* · *#corregir* · *#medios*',
  '   Herramientas de texto y medios recientes.',
  '› “Recuérdame…” · “crea una encuesta…” · “busca en internet…”',
  '   Utilidades por lenguaje natural.',
  '',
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
  '',
  '*ⓘ ¿Cómo usarlo?*',
  'Envía el comando junto a una foto o video, o responde al archivo con el comando correspondiente.',
];

const handler = async (message, sock, reply, isGroup, body, owner = false) => {
  const lines = isGroup
    ? [...USER_MENU.slice(0, USER_MENU.indexOf('*INTELIGENCIA ARTIFICIAL · PRIVADOS*')), '🛡️ En grupos solo se permiten menú y creación de stickers. La IA y otros comandos funcionan únicamente en privado.', '', `_Duración máxima del sticker de video: ${stickerSeconds(owner)} s._`]
    : [...USER_MENU, '', `_Duración máxima del sticker de video: ${stickerSeconds(owner)} s._`];
  if (owner && !isGroup) lines.push('', '_Menú para el dueño:_ `#menu-owner`', '`#on` / `#off` — Solo texto / apagar respuestas automáticas.', '`#mute` / `#unmute` — Silenciar o reactivar este chat.', '`#voz on` — Solo voz global.', '`#bio` — Consultar biografía.');
  await reply(`\n${lines.join('\n')}`);
};

module.exports = { command: '#menu', aliases: ['#ayuda', '#help', '#comandos'], handler };
