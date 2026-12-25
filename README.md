<div align="center">

# ⚡ Nexus WhatsApp Assistant
### NWA · WhatsApp, stickers e inteligencia artificial

![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)
![WhatsApp](https://img.shields.io/badge/WhatsApp-Bot-25D366?logo=whatsapp&logoColor=white)
![Licencia](https://img.shields.io/badge/Licencia-Nexus-6441A5)
![KataBump](https://img.shields.io/badge/Hosting-KataBump-1F2937)

[Funciones](#-funciones) · [Grupos](#-protección-de-grupos) · [Instalación](#-instalación) · [Licencia](#-licencias)

</div>

## ✨ Funciones

- 🎨 Creación de stickers a partir de imágenes y videos.
- 💬 Chatbot en conversaciones privadas, con memoria de hasta 32 mensajes recientes (12.000 caracteres de contexto en texto).
- 🎙️ Modo de voz independiente: `#voz on` lo activa, `#voz off` lo desactiva; texto y audio en chats privados. Apagado por defecto, utiliza Google TTS únicamente tras activarlo.
- 🔒 Protección de grupos: los mensajes normales y los comandos de IA quedan bloqueados.
- ⚙️ Controles de propietario y configuración del bot.
- 🧩 Persistencia e integración con Firebase.

## 🛡️ Protección de grupos

En grupos, el punto de entrada `index.js` solo admite los siguientes comandos explícitos:

| Comando | Función |
| --- | --- |
| `#menu` | Mostrar menú |
| `#s` / `#sticker` / `#stiker` | Crear sticker |
| `#s+a` | Crear sticker de video con sonido |

El chatbot automático y los demás comandos no responden en grupos. Se conservan las restricciones de los grupos autorizados y los límites del bot. La atención en privado mantiene su funcionamiento.

## 🚀 Instalación

1. Instala Node.js 24.12 o superior.
2. Copia [config.example.js](config.example.js) a `config.js` localmente.
3. Configura tus propias credenciales de Firebase y proveedores de IA. Las claves permanecen fuera del repositorio.
4. Ejecuta:

   ```bash
   npm ci
   npm start
   ```

Utiliza `index.js` como punto de entrada. No publiques ni compartas la sesión de Baileys, números privados, códigos de vinculación, archivos de configuración reales ni datos de usuarios.

## 📚 Enlaces

- [Repositorio oficial de NWA](https://github.com/Josxe155/Nexus-WhatsApp-Assistant)
- [KataBump](https://katabump.com/)
- [Documentación de KataBump](https://docs.katabump.com/)
- [Baileys](https://github.com/WhiskeySockets/Baileys)
- [Firebase](https://firebase.google.com/docs)
- [Integración NWA](INTEGRACION_NWA.md)
- [Integración multimedia](INTEGRACION_MULTIMEDIA_FIREBASE.md)

## 📜 Licencias

El código original de Nexus se publica bajo la [Licencia Nexus](LICENSE), con derechos reservados. El código de BotStickers conserva su [licencia MIT](LICENSE-BotStickers). Consulta los [avisos de terceros](NOTICE.md).

No es un servicio oficial de WhatsApp ni de Meta.
