// =====================================================
// CONFIGURACIÓN INTERNA DE NEXUS AI
// =====================================================
// Guía rápida:
// Configura el propietario y claves mediante variables de entorno.
// No publiques credenciales.
// 3) Edita promptIA si quieres cambiar la personalidad.
// 4) Edita blacklist para bloquear grupos, números o chats.
// 5) El TTS manda audio tipo nota de voz sin gastar tokens de IA.
// =====================================================

export const CONFIG = {
  // Nombre interno del bot. Solo aparece en consola/logs.
  nombreBot: 'Nexus AI',

  // Las claves se proporcionan en el entorno o en config.js privado.
  apiKeys: {
    groq: process.env.GROQ_API_KEY || '',
    openrouter: process.env.OPENROUTER_API_KEY || '',
    pollinations: process.env.POLLINATIONS_API_KEY || ''
  },

  // =====================================================
  // FIREBASE: MEMORIA TOTAL DE NEXUS
  // =====================================================
  // Realtime Database = solo blacklist dinámica.
  // Firestore = usuarios, conversaciones, mensajes recientes, archivos, resúmenes y recordatorios.
  // Para activarlo de verdad debes pegar los datos de una Service Account.
  firebase: {
    activado: true,

    webConfig: {},
    databaseURL: process.env.FIREBASE_DATABASE_URL || '',
    serviceAccount: {},

    memoria: {
      activada: true,
      guardarUsuarios: true,
      guardarConversaciones: true,
      guardarArchivos: true,
      guardarPreferencias: true,
      guardarResumenFirestore: true,
      maxMensajesRecientes: 14,
      maxCaracteresContexto: 3500,
      maxCaracteresResumen: 3500
    },

    recordatorios: {
      activados: true,
      revisarCadaMs: 30 * 1000,

      // false = recuerda en el mismo chat que pidió el recordatorio.
      // true = manda todos los recordatorios al owner.
      enviarAlOwner: false,

      // Si Firebase falla o no está configurado, se guarda en src/data/recordatorios-locales.json.
      usarRespaldoLocal: true,

      // Cuando el usuario escribe solo .recordatorio, Nexus responde con esta guía.
      mostrarPlantillaSiFaltaFormato: true
    }
  },

  // Estado inicial cuando el bot arranca.
  iaActivaAlIniciar: true,

  // Identificador del propietario, sin incluir un teléfono real en el código.
  owner_id: process.env.NWA_OWNER_ID || '',

  // Opcional: si WhatsApp usa @lid y tu .on/.off no funciona, pon aquí tu LID sin @lid.
  owner_lid: '',

  // Opcional avanzado: JIDs exactos autorizados como owner.
  owner_jids: [],
      // Datos del dueño del WhatsApp.
  // Nexus responde desde el WhatsApp de esta persona.
  dueno: {
    nombrePrincipal: process.env.NWA_OWNER_NAME || 'Propietario',
    nombresAlternativos: [],
    nombreCompleto: process.env.NWA_OWNER_NAME || 'Propietario',
    nombreParaMostrar: process.env.NWA_OWNER_NAME || 'Propietario'
  },

  // Comandos internos.
  // .on y .off solo reaccionan al mensaje con ✅ o ❌.
  // .status sí puede enviar un texto corto al owner.
  comandos: {
    activar: '.on',
    desactivar: '.off',
    estado: '.status',
    ayuda: '.help',
    silenciar: '.mute',
    activarChat: '.unmute',
    recordatorio: '.recordatorio',
    registro: '.nexus',
    media: '.media',
    imagen: '.imagen',
    sticker: '.sticker',
    gif: '.gif',
    video: '.video'
  },

  // Prefijo para llamar a Nexus en chats privados o grupos.
  // Ejemplos válidos: "Nexus ayúdame", "nexus: explica esto", "@Nexus dime...".
  activacionPorPrefijo: {
    activada: false,
    prefijos: ['nexus', '@nexus'],

    // En grupos evita que Nexus responda a todo; solo responde cuando lo llaman por prefijo.
    requerirEnGrupos: true,

    // En privado seguirá respondiendo normal, pero si escriben el prefijo también lo entiende.
    requerirEnPrivados: true,

    // Si el mensaje dice "Nexus hola", a la IA solo le llega "hola".
    quitarPrefijoDelMensaje: true
  },

  // Prefijo privado del owner. Este sistema es aparte del flujo normal:
  // si propietario escribe "Nexus ..." desde su propio WhatsApp, Nexus responde citando ese mensaje.
  prefijoOwner: {
    activado: true,
    prefijos: ['nexus', '@nexus'],
    responderConReply: true,
    quitarPrefijoDelMensaje: true
  },

  // Mensajes editables: permite que Nexus edite mensajes propios cuando una función lo use.
  // No se abusa de esto en cada respuesta; queda como capacidad controlada.
  mensajesEditables: {
    activados: true,
    usarEdicion: true
  },

  // Reacciones para comandos.
  reacciones: {
    correcto: '✅',
    fallo: '❌',
    mute: '🔇',
    unmute: '🔊',
    recordatorio: '⏰'
  },

  // Logs privados por WhatsApp.
  // Solo manda eventos importantes al owner, no cada mensaje.
  logsWhatsapp: {
    activados: true,
    avisarConexion: true,
    avisarCambiosEstado: true,
    avisarSinTokens: true,
    avisarReactivacion: true,
    resumenPeriodico: true,
    intervaloResumenMs: 90 * 60 * 1000
  },

  // TTS: texto a voz.
  // No usa tokens de Groq/Pollinations/OpenRouter.
  // Para que WhatsApp reproduzca bien una nota de voz, Nexus convierte MP3 a OGG/OPUS.
  // Si la conversión falla, manda MP3 como audio normal. Si todo falla, deja solo texto.
  tts: {
    activado: true,

    // true = manda texto y después audio. Así la persona puede leer o escuchar.
    enviarTextoTambien: true,

    // true = lo manda como nota de voz / audio PTT.
    enviarComoNotaDeVoz: true,

    // Regla estricta: solo se genera audio cuando la respuesta de Nexus es larga.
    // Los mensajes cortos SIEMPRE se responden solo por texto, aunque pidan voz/audio.
    minCaracteresParaAudio: 700,
    minPalabrasParaAudio: 90,

    idioma: 'es',
    lento: false,

    // Límite real de duración. Cambia a 30 si quieres audios más cortos.
    maxDuracionSegundos: 60,

    // Aproximación conservadora para no superar el tiempo máximo.
    caracteresPorSegundoEstimados: 13,

    // Google TTS funciona mejor con fragmentos cortos; Nexus trocea el texto internamente.
    maxCaracteresAudio: 5000
  },

  blacklist: {
    activada: true,
    ignorarTodosLosGrupos: true,
    nombresDeGruposIgnorados: [],
    palabrasEnNombreGrupoIgnoradas: [],
    ignorarEstadosWhatsApp: true,
    numerosIgnorados: [],
    chatsIgnorados: []
  },

  // Búsqueda web: Nexus puede indagar cuando necesita información factual o significado.
  busquedaWeb: {
    activada: true,
    timeoutMs: 8000,
    maxCaracteresConsulta: 140,
    maxCaracteresResultado: 900,
    patronesActivadores: [
      'qué es', 'que es', 'quién es', 'quien es', 'dónde queda', 'donde queda',
      'qué significa', 'que significa', 'significado de', 'busca', 'investiga',
      'información sobre', 'informacion sobre', 'actualmente', 'hoy', 'último', 'ultimo'
    ]
  },

  // Acciones permitidas. Las funciones peligrosas siguen apagadas.
  accionesWhatsapp: {
    activadas: true,
    encuestas: true,
    contactos: true,
    eventos: true,
    bioPerfil: true,
    fotos: false,
    imagenes: true,
    stickers: true,
    gifs: true,
    videos: true,
    documentos: false,
    estados: false,
    fotoPerfil: false
  },

  // Generación multimedia con Pollinations para stickers/imágenes/GIF/video.
  // Pollinations es la opción primaria porque expone endpoints simples de imagen
  // y capacidades de audio/video con límites/keys según disponibilidad del servicio.
  generacionMedia: {
    activada: true,
    proveedorPrincipal: 'pollinations',
    timeoutMs: 90 * 1000,
    maxCaracteresPrompt: 600,
    pollinationsApiKey: process.env.POLLINATIONS_API_KEY || '',
    modelos: {
      imagen: 'flux',
      video: 'seedance'
    },
    imagen: {
      width: 1024,
      height: 1024,
      sinLogo: true,
      enhance: true
    },
    sticker: {
      width: 768,
      height: 768,
      estilo: 'sticker de WhatsApp, fondo transparente si es posible, personaje expresivo, bordes limpios'
    },
    video: {
      experimental: false,
      timeoutMs: 180 * 1000
    }
  },

  // Multimedia entrante que Nexus puede analizar. No autoriza envío de archivos.
  // La visión admite imágenes, videos, GIFs y stickers cuando el formato/tamaño lo permite.
  multimediaEntrante: {
    imagenes: true,
    videos: true,
    audios: true,
    documentos: true,
    maxBytesVision: 12 * 1024 * 1024
  },

  contactosPermitidos: [],

  // Modo ahorro: Nexus responderá semi corto para no gastar tantos tokens.
  ahorroTokens: {
    activado: true,
    maxTokensRespuesta: 360,
    maxCaracteresEntradaTexto: 3500,
    maxCaracteresArchivo: 9000,
    desactivarSiTodasLasApisSinTokens: true,
    revisionAutomaticaMs: 15 * 60 * 1000,
    textoPrueba: 'ok'
  },

  // Estilo de respuesta normal: menos preguntas, más natural y con emojis suaves.
  estiloRespuestas: {
    chatNormal: true,
    emojisAutomaticos: true,
    maxEmojisAutomaticos: 1,
    evitarPreguntasInnecesarias: true,
    preguntaSoloSiEsNecesaria: true
  },

  // Control de cambios bruscos de tema.
  contexto: {
    detectarCambioTema: true,
    prioridadMensajeActual: true,
    noArrastrarTemaAnteriorSiCambia: true
  },

  mensajeAusenciaInicial: 'El propietario no está disponible en este momento.',

  // Avisos de ausencia automáticos.
  // Desactivado para que Nexus no repita “propietario no está disponible” en mensajes normales.
  avisosAusencia: {
    enviarAvisoInicialAutomatico: false
  },

  // Prompt principal de la IA.
  // Personalidad pública, personalizable por variables de entorno.
  promptIA: process.env.NWA_SYSTEM_PROMPT || 'Eres Nexus Assistant. Responde de forma clara, respetuosa y útil. Respeta la privacidad y no actúes en nombre del propietario sin autorización.',

  mensajeErrorIA: '❌ Nexus AI tuvo un error procesando tu mensaje. Intenta de nuevo más tarde.',

  // Modelos actualizados.
  // Groq: texto principal. Pollinations: documentos, visión y multimedia. OpenRouter: respaldo textual.
  modelos: {
    groqTexto: 'llama-3.3-70b-versatile',
    groqAudio: 'whisper-large-v3-turbo',

    // Pollinations para texto auxiliar, documentos y visión.
    pollinationsTexto: 'openai',
    pollinationsVision: 'openai',
    pollinationsImagen: 'flux',
    pollinationsVideo: 'seedance',

    openrouterTexto: 'openrouter/free',
    openrouterRespaldo: [
      'openrouter/free',
      'openai/gpt-oss-120b:free',
      'meta-llama/',
      'llama-3.3-70b-instruct:free',
      'z-ai/glm-4.5-air:free',
      'qwen/qwen3.6-plus:free'
    ]
  },

  ordenApis: ['Groq texto', 'Pollinations documentos/visión/multimedia', 'OpenRouter respaldo'],
  esperaAntesDeResponderMs: 700,
  guardarUltimosChats: 80
};


// El segundo proyecto es la autoridad para credenciales de APIs y Firebase.
// No duplicar claves privadas en módulos ni alterar su sesión Baileys.
import { createRequire as __createRequire } from 'node:module';
const __require = __createRequire(import.meta.url);
const __baseConfig = __require('../config.js');
CONFIG.apiKeys.groq = process.env.GROQ_API_KEY || __baseConfig.GROQ_API_KEY || CONFIG.apiKeys.groq;
CONFIG.apiKeys.openrouter = process.env.OPENROUTER_API_KEY || __baseConfig.OPENROUTER_API_KEY || CONFIG.apiKeys.openrouter;
CONFIG.apiKeys.pollinations = process.env.POLLINATIONS_API_KEY || CONFIG.apiKeys.pollinations;
CONFIG.firebase.activado = false; // La instancia Firebase del proyecto base ya está activa.
