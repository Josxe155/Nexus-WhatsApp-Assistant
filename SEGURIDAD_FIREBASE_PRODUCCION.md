# Nexus — Firebase en producción

## Estado de reglas incluidas
- `database.rules.json`: `.read: false`, `.write: false`.
- `firestore.rules`: `allow read, write: if false`.
- El SDK Firebase Admin usado en el servidor omite las reglas de seguridad de cliente. Por eso la seguridad depende de proteger la cuenta de servicio y limitar su IAM.
- `firebase.json` referencia ambos archivos y los índices.

## Publicar en el proyecto correcto
1. Instala Firebase CLI e inicia sesión: `npm install -g firebase-tools && firebase login`.
2. Verifica cuidadosamente el ID de proyecto: `firebase projects:list`.
3. Despliega reglas explícitamente: `firebase deploy --only database,firestore:rules --project TU_PROJECT_ID`.
4. Comprueba las reglas publicadas en Firebase Console y prueba que los clientes no autenticados no pueden leer ni escribir.
5. Nunca despliegues contra un proyecto distinto sin revisar primero su configuración.

## Seguridad operativa
- No subas `config.js`, cuentas de servicio ni `baileys_auth_info/` a repositorios públicos.
- Rota claves de API o claves privadas si han sido compartidas.
- Aplica privilegios mínimos a la cuenta de servicio en IAM y mantén copias cifradas de la sesión.
- Las reglas no sustituyen controles del backend Admin SDK.

## Mejoras del chatbot
- Validación del tamaño declarado y descargado de medios (12 MiB; documentos 16 MiB).
- Archivos no compatibles se reportan como no legibles sin inventar análisis.
- El historial textual se delimita para reducir confusión entre contexto e instrucciones.
- Se validan nombres de claves de configuración antes de escribir en Realtime Database.

## Verificación
- Comprobación de sintaxis de los tres módulos editados: correcta.
- Pruebas automáticas: no ejecutables completamente en este entorno porque no está instalado `firebase-admin` ni el resto de `node_modules`. Esto NO acredita funcionamiento integral.
- No se han modificado los archivos de stickers ni los archivos de sesión de Baileys.
