'use strict';

// Plantilla: copia este archivo como config.js y completa tus credenciales.
// No publiques config.js ni compartas claves privadas.
module.exports = {
  NODE_ENV: 'production',
  BOT_NAME: 'Nexus Assistant',
  OWNER_NUMBERS: ['593XXXXXXXXX'],
  PAIRING_NUMBER: '',
  PORT: '3000',
  FIREBASE: {
    DATABASE_URL: 'https://TU-PROYECTO-default-rtdb.firebaseio.com/',
    PROJECT_ID: 'TU-PROYECTO',
    SERVICE_ACCOUNT: {
      type: 'service_account',
      project_id: 'TU-PROYECTO',
      private_key_id: '',
      private_key: '-----BEGIN PRIVATE KEY-----\nPEGA_AQUI_TU_CLAVE\n-----END PRIVATE KEY-----\n',
      client_email: '',
      client_id: '',
      auth_uri: 'https://accounts.google.com/o/oauth2/auth',
      token_uri: 'https://oauth2.googleapis.com/token',
      auth_provider_x509_cert_url: 'https://www.googleapis.com/oauth2/v1/certs',
      client_x509_cert_url: '',
      universe_domain: 'googleapis.com'
    }
  },
  GROQ_MODEL: 'openai/gpt-oss-20b',
  GROQ_API_KEY: '',
  GEMINI_API_KEY: '',
  OPENROUTER_API_KEY: '',
  OPENROUTER_SITE_URL: '',
  STICKER_MAX_KB: 1000
};
