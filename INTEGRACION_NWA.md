# Integración NWA Pollinations 2.3.0

- Base: segundo tar.gz original.
- Motor de chatbot: `src/modulos/inteligencia.js` y `src/apis/*` del primer archivo, invocado desde `services/nwa-chatbot.js`.
- Eliminado: `services/ai.js` del segundo proyecto (incluido Gemini Vision).
- Eliminado el comando `#vision` de comandos, menú y mensajes de ayuda.
- Se conserva `index.js` del proyecto base, con solo dos cambios de texto en la referencia al comando eliminado.
- Se conserva íntegramente `baileys_auth_info/`, `utils/baileys.js`, y los plugins de stickers.
- El comando `#chat reset` ya no borra historial: el motor NWA administra su contexto.
- No se fusionaron ni iniciaron las sesiones de WhatsApp del primer archivo.
- Dependencias nuevas: axios y form-data. Ejecutar `npm install` antes de iniciar.
- IMPORTANTE: `src/configuracion.js` del primer archivo contiene claves API; revócalas y reemplázalas si han sido compartidas.
- Pruebas en vivo con WhatsApp y APIs externas no realizadas.
