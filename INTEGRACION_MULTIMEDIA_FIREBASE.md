# Integración NWA multimedia + Firebase (proyecto base)

- Proyecto base: archive-2026-12-20T181600Z.tar.gz.
- Motor de inteligencia: NWA Pollinations 2.3.0, sin Gemini Vision ni comando #vision.
- Mensajes automáticos sin caption: se enrutan al chatbot (imágenes, videos, GIF, stickers, audios, documentos).
- Procesamiento: src/modulos/archivos.js (extracción PDF/DOCX/texto, Whisper para audio, adjuntos y mensajes visuales citados); src/modulos/inteligencia.js (Groq, Pollinations Vision, OpenRouter).
- Video/GIF: se procesa un fotograma representativo, no el video completo. Archivos no soportados no se interpretan mágicamente.
- APIs: claves Groq y OpenRouter del config.js base; Pollinations del primer NWA (o POLLINATIONS_API_KEY en entorno).
- Firebase: solo se inicializa services/firebase.js del proyecto base, para estados y conversaciones. Se desactiva la segunda inicialización de Firebase de NWA para evitar dos proyectos Firebase simultáneos.
- Historial: persistencia Firestore del proyecto base. No se inyecta historial visual previo en análisis de archivos actuales.
- Intactos: baileys_auth_info/, utils/baileys.js, plugins de stickers y utilidades de stickers. La sesión del primer NWA no se utiliza.
- Dependencias nuevas: pdf-parse, mammoth, ffmpeg-static. Ejecutar `npm install` antes de `npm start`; el package-lock se actualizará en el entorno con acceso a npm.
- Limitación de verificación: sin instalación de dependencias ni acceso a WhatsApp/APIs no fue posible ejecutar pruebas funcionales de extremo a extremo. Se realizaron comprobaciones estáticas de sintaxis y comparación de archivos críticos.
- Seguridad: ambos archivos fuente contenían credenciales privadas. Rotar las claves API y las cuentas de servicio Firebase expuestas en archivos compartidos.
