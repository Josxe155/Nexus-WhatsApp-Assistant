<div align="center">

# ⚡ Nexus WhatsApp Assistant
### Tu asistente Nexus en WhatsApp

Conversaciones privadas, voz, visión, recados y herramientas útiles en un solo lugar.

![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)
![WhatsApp](https://img.shields.io/badge/WhatsApp-Bot-25D366?logo=whatsapp&logoColor=white)
![Licencia](https://img.shields.io/badge/Licencia-Nexus-6441A5)
![KataBump](https://img.shields.io/badge/Hosting-KataBump-1F2937)
![Firebase](https://img.shields.io/badge/Firebase-Memoria-FFCA28?logo=firebase&logoColor=black)
![Node Tests](https://img.shields.io/badge/Pruebas-Node.js-218739?logo=nodedotjs&logoColor=white)
![Privados](https://img.shields.io/badge/IA-Solo%20privados-1266A7)
![Voz](https://img.shields.io/badge/Modo-Texto%20%7C%20Voz-7C3AED)

[Funciones](#-funciones) · [Grupos](#-protección-de-grupos) · [Instalación](#-instalación) · [Seguridad](#-seguridad-y-privacidad) · [Licencia](#-licencias)

</div>

## ✨ Funciones

- 🎨 Creación de stickers a partir de imágenes y videos.
- 💬 Chatbot en conversaciones privadas, con memoria de hasta 32 mensajes recientes (12.000 caracteres de contexto en texto).
- 🎙️ Modo global exclusivo: `#voz on` activa solo voz, `#on` recupera el modo guardado y `#off` apaga la IA. Solo el propietario cambia el modo.
- 🔒 Protección de grupos: los mensajes normales y los comandos de IA quedan bloqueados.
- ✉️ Recados privados y última actividad del propietario.
- 🗣️ Invoca Nexus con `@Nexus` o responde citando una respuesta del asistente desde tu propio número.
- 📝 Herramientas de texto para resumir, traducir, explicar y corregir.
- ⚙️ Controles de propietario y configuración del bot.
- 🧩 Persistencia e integración con Firebase.

## 🛡️ Protección de grupos

**Chatbot Nexus.** Solo conversa en privado. Ni los permisos de stickers, ni una mención, ni responder a un mensaje activan la IA en un grupo. El registro administrativo verifica al propietario y ejecuta controles sin llamar al chatbot.

**Creador de stickers.** Para administrarlo, envía `#menu-owner` por privado o desde la cuenta vinculada en el registro verificado. Los siguientes controles se aplican únicamente al creador.

| Comando del dueño | Efecto |
| --- | --- |
| `#grupos on` / `#grupos off` | Activa o pausa los comandos de stickers en grupos, incluso para el dueño. Conserva la selección. |
| `#listagrupos` | Muestra los números y la selección guardada. |
| `#permitir 2` / `#quitar 2` | Añade o quita el grupo 2. Tras la primera selección solo están permitidos los grupos elegidos. Quitar el último deja la selección vacía. |
| `#grupos todos` | Permite todos los grupos cuando el acceso está activo. |
| `#privado on` / `#privado off` | Controla el acceso de los usuarios al creador en privado. La IA conserva su propio modo y sus pausas. |
| `#limites on` / `#limites off` | Activa o desactiva la cuota de stickers. También se acepta `#limite`. Sin argumento muestra el estado. |

Con los límites activos, cada persona, incluido el dueño, puede crear **5 stickers en 60 segundos y 15 en una hora**. Se suman sus envíos en privado y en todos los grupos. Las conversiones en curso reservan un cupo y los fallos lo liberan. Las cuotas se guardan en memoria por instancia y se reinician al reiniciar el proceso. El interruptor se conserva en los ajustes. Con los límites apagados sigue activa la protección básica contra ráfagas.

En grupos habilitados se admiten los siguientes comandos de creación:

| Comando | Función |
| --- | --- |
| `#menu` / `#comandos` | Mostrar el menú de stickers del chat. Edición y conversión solo en privado. |
| `#sticker` / `#stiker` | Crear un sticker sin sonido desde un archivo adjunto o citado |
| `#s+a` | Enviar un video de WhatsApp con este comando en la descripción o responder al video para crear un sticker con sonido |
| `#s <enlace>` | Crear un sticker cuadrado desde una imagen o publicación compatible |
| `#s <enlace> completo` | Conservar la imagen entera con márgenes transparentes |
| `#s <enlace> "Hola"` | Añadir texto al sticker |

**Stickers de TikTok.** En TikTok pulsa Compartir → Copiar enlace y pega el enlace después de `#s`. Se admiten enlaces HTTPS de videos públicos individuales, incluidos `vm.tiktok.com`, `vt.tiktok.com` y `www.tiktok.com/t/`.

- `#s <enlace>` crea un sticker animado cuadrado con el audio del TikTok si está disponible.
- `#s <enlace> completo` conserva el encuadre vertical.
- `#s <enlace> "Hola"` añade texto. El audio también se conserva con texto o con `completo`. Usa `#s` solo para enlaces y `#s+a` solo para videos adjuntos o citados en WhatsApp. Si no se puede extraer el sonido, Nexus avisa y envía el sticker sin audio.

Docker incluye [yt-dlp](https://github.com/yt-dlp/yt-dlp). Fuera de Docker, instala `yt-dlp` en el PATH o apunta `YT_DLP_PATH` a su ejecutable. Se descargan hasta dos videos a la vez, con un máximo de 50 MiB y 90 segundos de espera por descarga. Se aplica el límite de duración de stickers del bot. No se usan cuentas ni cookies de sesión. TikTok puede limitar el acceso desde el servidor. No se admiten perfiles, directos ni álbumes.

**Stickers desde enlaces de imagen.** Usa por ejemplo `#s https://raw.githubusercontent.com/github/explore/main/topics/nodejs/nodejs.png completo`. [Sharp](https://github.com/lovell/sharp) (Apache-2.0) convierte imágenes estáticas JPG, PNG y WebP en stickers WebP de 512 × 512. El enlace HTTPS debe responder directamente con la imagen, sin redirecciones ni inicio de sesión. Se aceptan hasta 8 MiB y 16 megapíxeles. El bot comprueba la dirección pública con [ipaddr.js](https://github.com/whitequark/ipaddr.js) y permite hasta tres conversiones de enlaces de imagen a la vez. El propietario puede usar `#s-links off` y `#s-links on`.

Para publicaciones y reels públicos de Instagram se usa [Instaloader](https://github.com/instaloader/instaloader). Docker lo instala junto con FFmpeg. Fuera de Docker, instala Instaloader en el PATH o define `INSTALOADER_PATH`. Instagram puede bloquear descargas o exigir inicio de sesión. Para reels con audio usa `#s <enlace>`.

La IA no procesa mensajes ni responde en grupos, incluso para el propietario y con el modo de voz activo. El chatbot automático y los demás comandos no responden en grupos. Se conservan las restricciones de los grupos autorizados y los límites del bot. La atención en privado mantiene su funcionamiento. Una invocación escrita @Nexus o una cita no habilitan grupos. Los controles de acceso a grupos autorizados y los límites de stickers son independientes de los modos de la IA.

## 🚀 Instalación

1. Instala Node.js 24.12 o superior.
2. Copia [config.example.js](config.example.js) a `config.js` localmente.
3. Configura tus propias credenciales de Firebase, Groq, Gemini y OpenRouter. Usa proyectos de nivel gratuito sin facturación habilitada si deseas evitar cargos. Las claves permanecen fuera del repositorio.
4. Ejecuta:

   ```bash
   npm ci
   npm start
   ```

Utiliza únicamente `index.js` como punto de entrada. Los módulos antiguos de `src/iniciar-nexus.js` no equivalen al bot actual y no deben iniciarse en paralelo. No publiques ni compartas la sesión de Baileys, números privados, códigos de vinculación, archivos de configuración reales ni datos de usuarios.

## 💬 Chatbot y modo de voz

| Comando | Función |
| --- | --- |
| `@Nexus <mensaje>` | Consulta manual de texto en privado, incluso con el modo automático apagado o con silencio impuesto por el propietario |
| Reply a Nexus | Continuar una respuesta citada, incluso desde el propio teléfono |
| `#resumir` / `#explicar` | Resumir o explicar el texto que sigue |
| `#traducir` / `#corregir` | Traducir o corregir el texto que sigue |
| `#actividad` / `#quien` | Consultar actividad e identidad del propietario |
| `#recado <texto>` | Enviar un recado explícito al propietario |
| `#help` / `#ayuda` | Ayuda del chatbot y utilidades; no incluye comandos de stickers |
| `#medios` | Consultar metadatos y descripciones de medios recientes del propio chat |
| `#chat <mensaje>` | Consulta manual en privado |
| `#on` / `#off` | Reactivar el modo guardado / apagar IA global (solo propietario) |
| `#mute` / `#unmute` | Silenciar o reactivar un chat (solo propietario) |
| `#estado` | Consultar modo, silencio, memoria e invocación manual |
| `#bio` | Comprobar si la biografía del número vinculado coincide con el modo (solo propietario) |
| `#voz` / `#tts` | Consultar estado y ayuda de voz |
| `#voz on` / `#voz off` | Solo notas de voz / solo texto (global, solo propietario) |

El estado persiste en Firebase. `#on` recupera el último modo de respuesta (texto si aún no hay un modo guardado). `#off` apaga las respuestas automáticas y los comandos de IA dependientes del modo, sin apagar stickers. `@Nexus` permite una consulta puntual de texto sin cambiar el modo; con el modo apagado no guarda ni recupera memoria en Firestore. La invocación literal también atraviesa el silencio impuesto por el dueño sin guardar ni recuperar memoria; sigue respetando privacidad y pausa antispam. El modo global de voz está apagado inicialmente. No lee emojis ni marcas de formato y divide respuestas largas en notas consecutivas; no se duplica la respuesta como texto. Si falla la síntesis, se registra el error y puede aparecer un aviso breve, no la respuesta textual. Usa Google TTS y FFmpeg para OGG/Opus; si no se puede convertir, envía MP3 normal. La transcripción de audios entrantes usa Whisper de Groq, respetando los límites de medios.

## 🧠 Arquitectura e integración

- El punto de entrada de Node.js es `index.js`; las funciones se organizan en `plugins/`, `services/`, `utils/` y `src/`.
- Groq `openai/gpt-oss-20b` (razonamiento bajo) procesa texto; Gemini `gemini-3.5-flash-lite` analiza medios y documentos actuales. OpenRouter `openrouter/free` es el respaldo gratuito para texto y visión. No se eligen modelos de pago. La existencia de un modelo en el catálogo no garantiza cuota ni acceso con una clave específica. Ajustes privados opcionales: `GROQ_TEXT_MODEL` y `GEMINI_VISION_MODEL`.
- `services/firebase.js` es la única inicialización de Firebase Admin. Realtime Database almacena estados y ajustes por chat; Firestore almacena hasta 32 mensajes recientes por chat/remitente. El contexto textual se limita a 12.000 caracteres, priorizando la consulta actual y las intervenciones recientes. La memoria no tiene caducidad automática. El modo apagado y los chats silenciados no leen ni guardan nuevo contexto. Los controles y guardados se serializan para respetar el último cambio confirmado. Para medios ya analizados se conservan tipo, MIME, tamaño y descripción como contexto acotado; no se almacenan copias de las fotos, buffers, enlaces privados ni claves de cifrado.
- Los adjuntos privados se analizan automáticamente sin caption ni comando. Gemini recibe imágenes, stickers, video y PDF; en respaldo gratuito OpenRouter recibe imágenes o una muestra de fotogramas del video (no video completo), y texto extraído de PDF/DOCX/texto. Si no hay contenido legible, se informa sin inventar. No se analizan medios de visualización única. Los medios tienen un límite de 12 MiB y documentos de 16 MiB, aplicado también mientras se descargan por flujo. El análisis admite hasta dos trabajos simultáneos; limita la expansión de DOCX, los PDF de respaldo a 30 páginas de texto y no intenta recuperar visualización única.
- La sesión de Baileys y las funciones de stickers originales se conservan. El archivo de referencia de otro bot contenía unos 324 comandos con una arquitectura diferente; no se importó en bloque ni se incorporaron módulos de pago u ofuscados.

## 🔐 Seguridad y privacidad

- Mantén las claves de API y la cuenta de servicio Firebase fuera de GitHub, en la configuración privada del servidor. Rota cualquier clave que haya sido compartida. Nunca publiques la sesión de Baileys ni los datos de usuarios.
- Las reglas incluidas de RTDB y Firestore deniegan acceso de clientes. Firebase Admin no está sujeto a esas reglas: protege la cuenta de servicio mediante IAM de mínimo privilegio. Antes de publicar reglas, confirma el proyecto correcto y comprueba en Firebase Console que el acceso no autenticado esté denegado.
- La IA procesa mensajes y archivos mediante servicios externos; al activar voz, Google TTS recibe el texto de respuesta. No compartas datos sensibles con esos servicios. No se reutiliza contexto visual de otros archivos.
- La memoria usa un respaldo temporal acotado si Firebase no responde; no sustituye una copia privada de los datos. `#chat reset` no elimina historial en esta versión.
- Los proveedores gratuitos pueden limitar el uso. No se configura facturación automática.

## 🧪 Pruebas y operación

Los mensajes automáticos privados de un mismo chat/remitente se agrupan hasta que pasan 2 segundos sin mensajes nuevos (máximo 8 segundos por lote); una sola respuesta con 3 segundos de indicador de escritura. Los comandos con hashtag (incluida la creación de stickers) no entran en el lote. Los stickers recibidos para el chatbot sí se agrupan junto a otros medios y mensajes, y Nexus sintetiza una sola respuesta a todos. @Nexus sí agrupa ráfagas privadas. El arranque comprueba catálogos y autenticación por GET sin inferencia ni texto de usuarios, y registra solo estado. La consola distingue el modo de IA, los silencios y los lotes privados sin imprimir el texto de las conversaciones. Ejecuta `npm test` para comprobar modos, grupos, memoria, voz, adjuntos y agrupación sin enviar mensajes reales. Después de desplegar, verifica que la consola indique Firebase inicializado y Bot Conectado, y prueba texto y voz en privado. El arranque de KataBump utiliza `node index.js`; no necesita scripts de Windows ni shell. Las pruebas automatizadas no garantizan disponibilidad externa de los proveedores.

## 📚 Enlaces

- [Repositorio oficial de NWA](https://github.com/Josxe155/Nexus-WhatsApp-Assistant)
- [KataBump](https://katabump.com/)
- [Documentación de KataBump](https://docs.katabump.com/)
- [Baileys](https://github.com/WhiskeySockets/Baileys)
- [Firebase](https://firebase.google.com/docs)

## 📜 Licencias

El código original de Nexus se publica bajo la [Licencia Nexus](LICENSE), con derechos reservados. El código de BotStickers conserva su [licencia MIT](LICENSE-BotStickers). Consulta los [avisos de terceros](NOTICE.md).

No es un servicio oficial de WhatsApp ni de Meta.

### Actividad y recados del propietario

En privados y con la IA activa, `#actividad` consulta la última actividad registrada,
`#quien` identifica al propietario y `#recado <texto>` le envía un mensaje mediante
el chat consigo mismo. También reconoce preguntas y peticiones naturales de recados.
No rastrea presencia en tiempo real, no lee grupos y no reenvía historial ni mensajes
sin una petición explícita. La fecha registrada corresponde a mensajes manuales
nuevos del propietario mientras el bot está conectado, no a respuestas del bot.
El perfil se configura únicamente en el servidor mediante
`config/owner-profile.local.json` (ignorado por Git), con los campos
`name`, `aliases`, `display` y `timeZone`; no se deben publicar datos personales.

## 🧩 Acciones privadas y heartbeat

- **Recordatorios** mediante lenguaje natural, por ejemplo «recuérdame comprar pan en 10 minutos», «mis recordatorios» y «cancela recordatorio <código>». Persisten en Realtime Database, solo se entregan al chat solicitante con el modo habilitado y sin silencio; se respeta el orden por chat y se descartan avisos fuera del margen de entrega. Horario Ecuador continental.
- **Encuestas** explícitas: «crea una encuesta de qué prefieres, gato o perro» (también admite opciones separadas por `|`). Solo en el chat privado solicitante o registro administrativo verificado.
- **Reacciones**: cita un mensaje o medio y escribe «reacciona con 👍». Las reacciones espontáneas son ocasionales, limitadas a agradecimientos claros. No se reacciona automáticamente en grupos.
- **Edición/retirada**: propietario puede citar un mensaje reciente enviado por Nexus y ordenar «edita tu mensaje: texto» o «retira tu mensaje». Para todos, nunca borrado local ni mensajes personales. El control automático solo retira duplicados verificados del propio bot o corrige problemas objetivos de sus propios mensajes, con aviso privado al propietario y texto saneado. La retirada solicitada no garantiza que el destinatario no lo haya visto.
- **Contactos**: la orden se hace en el propio chat con Nexus, «envía contacto Nombre | +número del contacto | +número del destinatario | motivo», o con nombres de aliases privados previamente configurados. Para enviar una sola tarjeta, cita la confirmación y responde OK, confirmando el permiso de la persona; NO cancela. No extrae agendas ni realiza envíos masivos. La lista opcional `config/contactos-autorizados.local.json` queda fuera de Git. Su estructura tiene objetos `contactos` y `destinatarios` con alias y números; no publiques información personal.
- **Ubicación**: consulta puntual de un pin estático citado únicamente desde el chat personal del propietario; no envía ubicaciones a terceros, no rastrea ni recoge ubicaciones en vivo.
- **Búsqueda**: «busca en internet ...» consulta artículos públicos de Wikipedia mediante su API sin clave y proporciona enlaces verificables. No es un buscador general ni un servicio garantizado de noticias en directo.
- **Diagnóstico**: `#diagnostico` (propietario), `#perfil` (solo propio chat), `#estado`. Heartbeat interno en Realtime Database cada cinco minutos y al conectar/desconectar; aviso de salud exclusivamente al grupo administrativo del propietario cada cinco horas, persistido en Firebase para evitar duplicados. Si el proceso se detiene, no puede enviar por WhatsApp: requiere monitor externo. No genera tráfico artificial ni renueva el hosting por sí mismo.
- **Privacidad del bot**: `#privacidad off` pausa respuestas y memoria de este chat; `#privacidad on` quita esa pausa. No modifica ajustes de privacidad de la cuenta de WhatsApp, no elimina el historial y no anula el silencio del propietario. 
- Las acciones explícitas se limitan por chat y no se ejecutan sobre mensajes históricos recuperados; los controles de grupos siguen bloqueando la IA. Baileys no es oficial. Ninguna medida garantiza que WhatsApp no restrinja una cuenta.

### 🔐 Registro administrativo exclusivo

Crea un grupo del que seas el **único participante** y envía `#registro` desde tu teléfono vinculado. Nexus comprueba la lista de integrantes directamente con WhatsApp, vincula el identificador en Firebase y verifica de nuevo antes de cada aviso. Si entra otra persona, se pausa el envío; no se envía al chat privado anterior como respaldo. No se publica ni se necesita el enlace de invitación. El grupo recibe heartbeat cada cinco horas, recados destinados al propietario, avisos de mensajes propios corregidos y recordatorios personales; los recordatorios de terceros permanecen en sus chats respectivos. No hay conversación de IA ni almacenamiento de historial en grupos. En ese grupo puedes administrar modos, consultar diagnóstico/perfil, pedir recordatorios y encuestas, reaccionar a citas, consultar ubicaciones estáticas propias citadas, editar o retirar mensajes identificados del bot, y confirmar tarjetas solicitadas por ti. No vigila ubicaciones ni envía la tuya a otras personas.

**Auditoría del chatbot:** el respaldo temporal de conversaciones queda asociado a la versión de permisos; al cambiar modo o silencio no se recupera una escritura temporal de la versión anterior. Se limpian claves reconocibles y etiquetas internas antes de guardar respuestas o sintetizar voz. Los recados, imágenes y cambios de modo recuperados del historial no se ejecutan como acciones nuevas.

**Invocación manual y personalidad:** `@Nexus` (también `@nexus`) permite una consulta puntual incluso con `#off` o `#mute`, sin modificar el modo ni guardar el contexto cuando está apagado o silenciado; respeta la privacidad del interlocutor y la protección antispam. Nexus interpreta jerga, abreviaciones, groserías y emociones según su contexto con una respuesta natural y tolerante. Reevalúa idioma, registro, energía y extensión en cada turno según el mensaje actual y el contexto disponible del mismo chat, sin importar si es el dueño u otro contacto; adapta el tono cuando cambia el tema, sin repetir saludos, muletillas ni emojis por costumbre y sin cambiar permisos.

**Continuidad y tolerancia:** Nexus continúa el tema sin saludar en cada turno. Si repite una respuesta ya entregada, intenta reformularla una vez. Solo puntúa insultos claramente dirigidos al asistente, con cinco puntos por mensaje nuevo, en chats privados con memoria habilitada; no puntúa bromas ni citas. El contador temporal (0 a 100, reinicia tras una hora sin ataques o al reiniciar el proceso) registra porcentajes en consola sin contenidos y notifica al grupo privado verificado los umbrales 5, 15, 25, 50, 75 y 100. Al 100% puede contestar con una réplica coloquial moderada ante un ataque actual; nunca inicia insultos ni convierte los avisos en bloqueo de cuentas.

**Rechazo automático de llamadas / modo de juego:** en el registro exclusivo, escribe `#llamadas rechazar`, `#juego on`, «Nexus, voy a jugar» o «Nexus, quiero que todas las llamadas sean rechazadas». Desde tu propia cuenta también puedes escribir `@Nexus voy a jugar`; la confirmación llega al registro. `#juego off` o «@Nexus, ya terminé de jugar» restaura las llamadas normales; `#llamadas` consulta el estado. El servidor espera aproximadamente 2 segundos desde que recibe cada oferta de llamada privada verificada, revalida modo, identidad y excepciones y solo intenta el rechazo dentro de una ventana local de 3 segundos. Omite llamadas grupales, LIDs no resueltos y llamadas ya aceptadas o terminadas. Cada rechazo confirmado genera un único aviso con nombre o ID disponible y hora de Ecuador en el registro privado verificado; no se notifican rechazos no confirmados. La latencia de WhatsApp y del dispositivo puede variar, y el retraso no garantiza evitar restricciones. Acepta además «@Nexus activa el rechazo de llamadas», «@Nexus desactiva el rechazo de llamadas», «@Nexus no rechaces las llamadas» y consultas de estado. Se procesa el comando de forma determinista, no con el modelo conversacional. La lista privada `config/call-policy.local.json` (ignorada por Git) contiene excepciones de números internacionales configuradas por el propietario, que se aplican exclusivamente al rechazo de llamadas: no impiden #mute, #unmute, privacidad, antispam ni otros controles del chat.

**Protección anti-spam:** una ráfaga de 15 mensajes distintos en 15 segundos o 8 mensajes de texto idénticos en 30 segundos puede pausar únicamente las respuestas y memoria del chatbot durante 10 minutos. Se excluyen grupos y remitentes de identidad incierta; la excepción de llamadas no afecta esta protección. El registro recibe un aviso; no se borra el historial ni se bloquea al contacto en WhatsApp.

**Control natural de mensajes:** el propietario puede escribir «@Nexus silencia los mensajes» (pausa global de respuestas automáticas), «@Nexus reactiva los mensajes», «@Nexus responde por voz», «@Nexus responde por texto», «@Nexus estado de los mensajes», «@Nexus silencia este chat» o «@Nexus reactiva este chat» (solo chat privado correspondiente). Las confirmaciones van al registro privado y se mantienen los comandos existentes y la invocación puntual. No modifica llamadas, notificaciones del teléfono, privacidad ni bloqueos de WhatsApp.

**Estadísticas privadas del propietario:** desde tu registro exclusivo, escribe `#conversaciones`, `#estadisticas` o «¿con quién hablo más?». Nexus muestra tus cinco chats privados con más mensajes manuales registrados y la última hora de envío (Ecuador). Solo cuenta actividad nueva cuando el modo de IA está activo y el chat no está silenciado ni tiene privacidad pausada. No solicita una sincronización completa ni extrae contactos. Si WhatsApp entrega chats existentes, registra sus identificadores y fecha de actividad sin confundirlos con un conteo histórico manual; los muestra como un apartado separado cuando faltan estadísticas. Conserva agregados acotados a 200 chats recientes; no envía estadísticas a proveedores ni a otros chats. Para mejorar el arranque de una conversación sin memoria de Nexus, aprovecha hasta seis textos del mismo chat recibidos por sincronización reciente, durante una hora en RAM, si el modo está activo y no está silenciado ni tiene privacidad pausada. No copia ese historial previo a Firebase, no ejecuta órdenes antiguas ni solicita sincronización completa. Si WhatsApp no entrega historial, usa únicamente el contexto de Firebase y el mensaje actual.

**Etiquetas personales:** desde el registro exclusivo, cita un recado y escribe `#etiqueta Nombre`, o usa `#etiqueta ID@lid | Nombre` con el identificador exacto indicado en un recado. El nombre se guarda en Firebase, asociado a un hash del ID. Los próximos recados mostrarán «Nombre (ID)». No se lee la agenda ni se publica ningún nombre o identificador.

Los recados muestran automáticamente el nombre guardado cuando WhatsApp lo entrega a Baileys en los metadatos de contactos de la sesión. Se consulta por el ID exacto del remitente, sin exportar ni guardar la agenda. Si no llega el nombre guardado, se muestra el perfil distinguido como tal o el ID solo. La etiqueta manual tiene prioridad. Para reaccionar de verdad, cita el mensaje o pide «reacciona a este mensaje con 👍»; el bot usa la acción nativa, no una respuesta de texto. Nexus reconoce al propietario por mensajes de su cuenta vinculada, no por afirmaciones del texto.

Para verificar el propietario, usa `#verificarowner` o pregunta «@Nexus, ¿quién soy?». Las acciones de editar/retirar exigen citar un mensaje emitido por Nexus, no un mensaje personal. El servidor conserva una prueba operativa de identificadores protegidos mediante hash (sin contenido) durante 48 horas y además comprueba los límites que impone WhatsApp; los mensajes anteriores a esta actualización no tienen prueba persistente.

Las respuestas del chatbot se adaptan a WhatsApp: negrita con un asterisco por lado, encabezados como negritas, tachado con una tilde, enlaces visibles y bloques de código conservados. No altera stickers.

Cuando un interlocutor privado pide explícitamente un contacto, Nexus solicita autorización en el registro del propietario. Solo el propietario puede citar el aviso y responder OK o NO; si no hay un número previamente autorizado, debe responder OK +código de país y número; los números locales ecuatorianos (09… o líneas fijas con 0 y código de área) se convierten a +593. Para otros países indica el prefijo internacional explícitamente. Nunca se comparte la agenda ni se entrega una tarjeta antes de esa aprobación.

En imágenes, videos, GIF y stickers compartidos sin pedir análisis, Nexus responde en conversación natural y breve, no con un resumen de lo visible. Cuando se solicita expresamente analizar o describir un medio, responde a esa solicitud. Los documentos conservan su ruta de análisis. La creación de stickers es independiente.

El contexto de cada interlocutor utiliza su identificador de WhatsApp internamente para aislar las conversaciones. A los proveedores solo se comunica el nombre disponible y la condición verificada de propietario cuando corresponde, nunca el LID o número como identificador adicional.

Si el destinatario cita una tarjeta de Nexus y dice «la persona es de Guatemala», Nexus reconoce el país y solicita una nueva autorización con el número correcto. Si la tarjeta citada ya está autorizada con el mismo país, no solicita otra aprobación; si cambia el número, necesita otro OK. No cambia el prefijo de un número ajeno por suposición; después de aprobar se envía una tarjeta corregida y se intenta retirar solo la tarjeta propia anterior. El prefijo identifica el plan telefónico, no la nacionalidad.

Pedir «crea un sticker» en lenguaje natural muestra los comandos existentes #s, #s+a y #menu; no ejecuta ni modifica el creador de stickers.

### Mantenimiento de dependencias

El servidor usa JWT con los datos de la cuenta de servicio de `config.js`. Realtime Database usa Firebase Admin y Firestore usa el cliente de Google Cloud. La cuenta necesita permisos IAM para ambas bases. El aviso de salud del registro de WhatsApp muestra el resultado de cada servicio por separado.

Las reglas versionadas en `database.rules.json` y `firestore.rules` cierran el acceso directo de los SDK cliente a ambas bases. Si el proyecto de Firebase es exclusivo de Nexus, compáralas con las reglas activas de ese proyecto antes de desplegar. Con la CLI autenticada en la cuenta del proyecto, publica únicamente las reglas con `firebase deploy --only database,firestore:rules --project ID_DEL_PROYECTO`.

La consola omite por defecto los registros de operaciones rutinarias. `NEXUS_CONSOLE_VERBOSE=1` vuelve a mostrarlos y `FORCE_COLOR=1` activa el color en consolas de hosting compatibles. El logger conserva los registros detallados en archivos.

### Mantenimiento y pruebas

- Ejecuta `npm ci` y `npm test` con Node.js 24.12 o superior. Las pruebas cargan `config.example.js` en lugar de las credenciales locales. Para iniciar el bot, prepara `config.js` como indica la instalación.
- Instala FFmpeg y FFprobe en el sistema o indica los ejecutables con `FFMPEG_PATH` y `FFPROBE_PATH`. El contenedor ya los incluye. Los stickers usan la cola de procesos de `utils/ffmpegQueue.js`.
- `index.js` inicia los servicios y comparte la sesión. En `runtime/`, `connection.js` vincula y reconecta la cuenta, `receiver.js` recibe eventos y sincroniza el historial, `administration.js` comprueba las órdenes del propietario y `messages.js` agrupa y distribuye los mensajes.
- El procesamiento de comandos registra el nombre del plugin, el resultado de la ejecución y la duración. Con `BOT_DEBUG_RECEIVE=1` se añade el tipo y tamaño de cada lote. Revisa los registros históricos antes de compartirlos.
- Los ajustes de acceso se escriben mediante reemplazo atómico en `config/settings.json`. Si el archivo falla, se restaura `config/settings.json.bak`. Si hay archivos dañados y ninguna copia válida, se deshabilitan grupos y privados y se activan los límites. Restaura una copia válida y reinicia. Conserva ambos archivos en almacenamiento persistente. Si faltan los dos, se aplican los valores de primera instalación.
- Los recordatorios vencidos dentro del margen de diez minutos se procesan cada 30 segundos, con hasta tres chats en paralelo y en orden por chat. Una entrega incierta no se repite automáticamente.

#### Código activo y legado

Los servicios actuales cargan `src/modulos/inteligencia.js`, `archivos.js` y `tts.js`. Estos módulos dependen de `src/configuracion.js`, `src/apis/` y los módulos de personalidad, estado, consola y logs de WhatsApp. Conserva estas dependencias.

La ruta antigua de `src/iniciar-nexus.js` incluye componentes que el arranque actual no necesita. Entre ellos están `whatsapp-bot.js`, `sesion-baileys.js`, `firebase.js`, `recordatorios.js`, `acciones-whatsapp.js`, `blacklist-dinamica.js`, `busqueda-web.js`, `contexto-tematico.js` y `memoria-total.js` dentro de `src/modulos/`. Se conservan como referencia. Para cambios en Firebase y recordatorios del bot actual usa `services/firebase.js` y `services/reminders.js`.
