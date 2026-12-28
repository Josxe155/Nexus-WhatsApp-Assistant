# Nexus WhatsApp Assistant

**NWA** reúne un asistente para conversaciones privadas de WhatsApp y un creador de stickers. Cada función tiene sus propios comandos, permisos y modos de uso.

[![Node.js 24.12+](https://img.shields.io/badge/Node.js-24.12%2B-339933?logo=nodedotjs&logoColor=white)](#instalación-autorizada)
[![Licencia NWA](https://img.shields.io/badge/Licencia-NWA%20%7C%20Derechos%20reservados-503690)](LICENSE)

[Stickers](#creador-de-stickers) · [Chatbot](#nexus-chat) · [Administración](#registro-administrativo) · [Instalación](#instalación-autorizada) · [Operación](#consola-y-diagnóstico) · [Licencia](#licencia-y-permisos)

> [!IMPORTANT]
> El repositorio es **público para consulta**. El código y los materiales originales de NWA están sujetos a la **Licencia NWA, con derechos reservados**. El código de BotStickers conserva su licencia MIT. Consulta los términos antes de usar, adaptar o redistribuir material del proyecto. [Licencia NWA](LICENSE) · [Avisos de terceros](NOTICE.md)

## Creador de stickers

Envía `#menu` para ver los comandos disponibles en el chat. En los grupos habilitados se pueden consultar el menú y crear stickers. La edición y las conversiones se usan en privado.

| Comando | Qué hace |
| --- | --- |
| `#sticker` o `#stiker` | Crea un sticker sin audio desde una imagen o un video adjunto o citado. Admite texto entre comillas. |
| `#s+a` | Crea un sticker con audio desde un video de WhatsApp. Usa el comando en la descripción del video o en una respuesta al video. |
| `#s <enlace>` | Convierte un video público de TikTok, una publicación pública de Instagram o una imagen HTTPS compatible. Conserva sonido cuando puede extraerlo. |
| `#s <enlace> completo` | Conserva el encuadre con márgenes cuando hace falta. Puedes añadir texto con el formato `#s <enlace> completo "Hola"`. |
| `#s-audio` / `#sr` | Añade audio a un sticker o usa un sticker como reacción. Cada comando guía un flujo de dos pasos. |
| `#s-name` | Personaliza el nombre del paquete y el autor de un sticker. |
| `#toimg` / `#tomp4` / `#cmp3` | Convierte stickers a imagen o video, o extrae el audio de un video. |
| `#recortar` | Convierte un video a formato cuadrado. Admite recorte, `barras` y `blur`. |

**Entradas compatibles.** TikTok admite videos públicos individuales y enlaces cortos. Instaloader procesa publicaciones y reels públicos de Instagram según disponibilidad. Para imágenes directas se aceptan JPG, PNG y WebP estático por HTTPS, hasta 8 MiB y 16 megapíxeles, con respuesta directa. TikTok e Instagram pueden limitar descargas desde el hosting. Si el video carece de una pista de audio utilizable, Nexus avisa y envía el sticker sin sonido. Usa materiales que tengas derecho a procesar.

### Controles del propietario

Consulta `#menu-owner` en privado o en el registro administrativo verificado.

| Comando | Qué controla |
| --- | --- |
| `#grupos on` / `#grupos off` | Activa o pausa el acceso al creador en grupos y conserva la selección. |
| `#listagrupos` · `#permitir 2` · `#quitar 2` | Consulta la lista y modifica qué grupos tienen acceso. El número 2 es un ejemplo de la lista. |
| `#grupos todos` | Permite todos los grupos cuando el acceso grupal está activo. |
| `#privado on` / `#privado off` | Controla el acceso al creador en chats privados. |
| `#limites on` / `#limites off` | Controla la cuota de stickers. `#limites` muestra el estado actual. |
| `#s-links on` / `#s-links off` | Controla la creación desde enlaces para usuarios. |
| `#duracion` / `#paquete` | Consulta y cambia el límite de duración o los metadatos del paquete. |

Con `#limites on`, el cupo es de **5 stickers por minuto y 15 por hora por persona**, incluido el propietario. Se suman los chats privados y grupales. El proceso reserva cupo mientras trabaja y libera las reservas fallidas. Los contadores viven en memoria y se reinician junto con el proceso. La protección básica contra ráfagas sigue activa con la cuota desactivada. Los permisos de stickers y los modos del chatbot se gestionan por separado.

## Nexus Chat

Nexus conversa en privado. Puede responder en texto o con notas de voz, analizar medios compatibles, resumir textos y consultar artículos públicos de Wikipedia. La conversación de IA está deshabilitada en grupos.

| Comando | Qué hace |
| --- | --- |
| `#chat <mensaje>` | Envía una consulta privada. `#chat` muestra la ayuda. |
| `@Nexus <mensaje>` | Solicita una respuesta puntual de texto, incluso con respuestas automáticas apagadas. Respeta el silencio del propietario, la privacidad y la protección antispam. |
| `#resumir` · `#traducir` · `#explicar` · `#corregir` | Procesa el texto que sigue al comando. |
| `#medios` · `#actividad` · `#quien` · `#recado <texto>` | Consulta medios recientes, actividad o identidad del propietario, o envía un recado explícito. |
| `#on` / `#off` | Reactiva el último modo guardado o apaga las respuestas automáticas. Solo el propietario. |
| `#voz on` / `#voz off` | Activa el modo de voz o quita el modo de voz. Solo el propietario. `#voz` muestra el estado. |
| `#mute` / `#unmute` | Aplica o retira el silencio del propietario en ese chat. |
| `#privacidad off` / `#privacidad on` | Pausa las respuestas y el uso futuro de memoria en ese chat, o retira esa pausa. |
| `#estado` / `#ayuda` | Consulta el estado del chat o los comandos de Nexus. |

Los controles de activación, silencio y voz reaccionan con ✅ si funcionan o ❌ si fallan. **`#on` también envía un mensaje con el último modo activo**, 🎙️ **Voz** o 💬 **Texto**. Si todavía no hay modo guardado, usa texto. El aviso incluye los contactos silenciados por el propietario cuando se entrega al chat personal del dueño o a su registro administrativo verificado. Nexus usa el nombre guardado que WhatsApp haya sincronizado y muestra el número con prefijo internacional cuando está disponible. Los silencios anteriores sin datos de identificación se cuentan por separado. `#unmute` retira el contacto de la lista. Los demás comandos del chatbot pueden mostrar ⚠️ cuando se detecta un fallo.

Nexus agrupa ráfagas de mensajes privados por chat. Los adaptadores de texto y visión usan Groq, Gemini y OpenRouter según disponibilidad. Las notas de voz usan Google TTS y FFmpeg. Las cuotas, los modelos habilitados y el acceso dependen de cada proveedor. Para consultar los servicios que intervienen en cada tipo de contenido, revisa [los adaptadores](src/apis/) y [la preparación de adjuntos](src/modulos/archivos.js).

## Registro administrativo

Desde la cuenta vinculada, envía `#registro` en un grupo del que seas el **único integrante**. Nexus fija el ID de ese grupo como registro único. Cambiar el nombre del grupo no altera el vínculo y otro grupo no puede tomar su lugar con `#registro`. Antes de ejecutar cada envío y cada reintento, Nexus confirma el ID y comprueba que la cuenta vinculada sigue siendo el único integrante. Si no puede verificarlo, bloquea el aviso sin redirigirlo a otro grupo. En ese registro puedes consultar `#diagnostico`, `#estado`, el perfil del bot y las estadísticas privadas con `#conversaciones`. Los avisos de salud y los recados destinados al propietario también llegan allí.

- **Recordatorios.** «Recuérdame revisar los stickers en 10 minutos». Se respetan el destino, los permisos del chat y el horario de Ecuador continental.
- **Acciones explícitas.** Puedes pedir encuestas, reaccionar a un mensaje citado y editar o retirar mensajes verificables del propio bot según los permisos y límites de WhatsApp.
- **Contactos.** Compartir una tarjeta requiere confirmación del propietario sobre el aviso citado. Las solicitudes pendientes caducan.
- **Llamadas.** `#llamadas` consulta el estado. `#juego on` y `#juego off` controlan el rechazo automático de llamadas elegibles. La política de llamadas es independiente del modo de conversación.

Para fijar también el destino desde el hosting, puedes asignar el **ID exacto del grupo** a la variable privada `ADMIN_GROUP_JID`. Si ya hay un grupo vinculado, los IDs deben coincidir. El bot conserva el vínculo del registro anterior al actualizar.

## Instalación autorizada

Los pasos de operación se destinan al titular y a quienes tengan permiso para usar NWA según la licencia aplicable.

1. Usa **Node.js 24.12 o superior** y **npm 10 o superior**. Instala FFmpeg y FFprobe. Para enlaces a TikTok e Instagram hacen falta yt-dlp e Instaloader, respectivamente.
2. Copia [`config.example.js`](config.example.js) a `config.js` **solo en el servidor o entorno privado**. Configura la cuenta propietaria, los datos de Firebase y las claves de los proveedores que vayas a usar.
3. Instala las dependencias, ejecuta las pruebas e inicia el bot.

   ```bash
   npm ci
   npm test
   npm start
   ```

4. Vincula la cuenta de WhatsApp desde el dispositivo. Conserva `baileys_auth_info/` y los ajustes en almacenamiento privado persistente. Ejecuta una sola instancia por sesión.

El punto de entrada de producción es [`index.js`](index.js). En KataBump se puede iniciar con `npm start`. Para Docker, usa un **contexto limpio que contenga solo los archivos versionados** y monta la configuración y la sesión al ejecutar el contenedor. El [Dockerfile](Dockerfile) instala las herramientas multimedia. WhatsApp y los stickers pueden iniciar si Firebase está caído. Los controles, la memoria y los avisos que dependen de Firebase esperan a que esté disponible. Si usas ejecutables instalados por separado, consulta `FFMPEG_PATH`, `FFPROBE_PATH`, `YT_DLP_PATH` e `INSTALOADER_PATH`.

## Consola y diagnóstico

La consola separa **🎙️ NEXUS** de **🧩 STICKERS** y muestra la versión, los ajustes de acceso y si responden las herramientas multimedia. Los avisos y errores aparecen con hora UTC. Los registros en archivo pueden contener detalles internos y deben mantenerse privados.

| Variable | Uso |
| --- | --- |
| `NEXUS_CONSOLE_LEVEL=warn` | Muestra avisos y errores en la consola. También admite `error` para mostrar solo errores. |
| `NEXUS_CONSOLE_VERBOSE=1` | Muestra eventos rutinarios que se ocultan por defecto. |
| `FORCE_COLOR=1` | Activa el color en una consola de hosting compatible. |
| `BOT_DEBUG_RECEIVE=1` | Amplía el diagnóstico de recepción con el tipo y tamaño de los lotes. |

El heartbeat registra el estado en Realtime Database cada cinco minutos y ante cambios de conexión. Cuando existe un registro administrativo disponible, el aviso periódico de WhatsApp se programa cada cinco horas e indica conexión, estado de las bases, tiempo activo del proceso en horas y minutos (por ejemplo, `25 h 07 min`) y memoria RSS. El heartbeat de Realtime Database conserva los segundos y también incluye `uptimeFormatted`; el contador se reinicia únicamente al reiniciarse el proceso, no por una reconexión de WhatsApp. Para detectar un proceso completamente detenido hace falta supervisión externa.

### Firebase y datos

- **Realtime Database** guarda modos, permisos, recordatorios, el registro administrativo y datos de operación. **Firestore** guarda memoria conversacional, con hasta 32 mensajes recientes por chat y remitente. El historial guardado carece de caducidad automática. Pausar la memoria deja intactos los datos anteriores.
- El servidor usa JWT con una cuenta de servicio. Las reglas versionadas de [Realtime Database](database.rules.json) y [Firestore](firestore.rules) cierran el acceso directo de los SDK cliente. Los permisos de servidor se controlan por IAM. Verifica en Firebase Console que el proyecto, las reglas publicadas y los permisos correspondan al despliegue.
- Comparte con los proveedores únicamente contenido que tengas derecho a procesar. Las claves, la sesión, los códigos de vínculo, los QR y los datos de usuarios deben mantenerse fuera del repositorio, de las imágenes Docker y de los reportes públicos.

### Mapa del código y mantenimiento

| Ruta | Responsabilidad |
| --- | --- |
| [`index.js`](index.js) y [`runtime/`](runtime/) | Arranque, conexión, recepción, administración y despacho. |
| [`plugins/`](plugins/) | Comandos, menús, controles de Nexus y funciones de stickers. |
| [`services/`](services/) | Firebase, conversación, voz, acciones privadas, recordatorios y salud. |
| [`utils/`](utils/) | Conversión y envío multimedia, colas, cuotas y consola. |
| [`src/`](src/) | Componentes de IA, archivos y TTS reutilizados. Incluye un arranque antiguo conservado como referencia. |
| [`test/`](test/) | Pruebas con configuración de ejemplo, sin conectar una cuenta real de WhatsApp. |

Las actualizaciones de Node y de dependencias se revisan de forma manual. Antes de desplegar un cambio, prueba el arranque, los permisos de ambas bases, los comandos privados y al menos una conversión de stickers con archivos de prueba.

## Licencia y permisos

**Copyright © 2026 Alexander Alvarado. Todos los derechos reservados sobre los materiales originales de NWA.**

La [Licencia NWA](LICENSE) reserva los derechos sobre el código, la documentación y los elementos de identidad visual originales en la medida en que pertenezcan al titular. Cuando la ley requiere autorización, la copia, ejecución, modificación, distribución, cambio de marca o uso de imágenes y logotipos exige permiso previo y por escrito. Los usos no autorizados que infrinjan derechos del titular podrán denunciarse ante la plataforma correspondiente y dar lugar a las acciones legales aplicables.

La [licencia MIT de BotStickers](LICENSE-BotStickers) y los derechos de terceros siguen vigentes. Las referencias a WhatsApp, Meta y otros servicios identifican integraciones. NWA es un proyecto independiente.

Para solicitar autorización o reportar una posible infracción, contacta al titular por un canal oficial de NWA. Incluye el enlace al material y una descripción. Comparte datos sensibles únicamente por un canal privado acordado con el titular.
