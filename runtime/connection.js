'use strict';

const config = require('../config');
const fs = require('fs');
const path = require('path');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const logger = require('../utils/logger');
const { loadBaileys } = require('../utils/baileys');
const { addOwner, OWNERS } = require('../config/owner');
const { callRejectionNotice } = require('../services/call-policy');
const { updateConnection } = require('../services/health');
const { isChatbotEnabled, getOwnerLabel } = require('../services/firebase');
const { installSendLimiter } = require('../utils/sendLimiter');
const { updateAssistantProfileStatus } = require('../utils/profileStatus');
const { installGroupCache, cachedGroupMetadata } = require('../utils/groupCache');
const { startTempCleaner } = require('../utils/tempCleaner');
const { installPendingProgress, watchConfirmations } = require('../utils/pendingProgress');
const { installOfflineBatch, countConfirmations } = require('../utils/offlineBatch');
const { createLoadProfile } = require('../utils/loadProfile');
const { logUploadErrors, uploadAgent } = require('../utils/mediaUpload');
const { useKeyWriteBehind, discardPendingKeys, removeSkippedKeyFiles } = require('../utils/keyWriteBehind');

module.exports = function createConnection({
  state: runtime, adminGroup, callPolicy, rememberAssistantReply, trackSentMessages, newCommandSession,
  withConnectedSocket, wakeSession, attachReceiver
}) {
  const AUTH_DIR = path.join(__dirname, '..', 'baileys_auth_info');
  const QR_FILE = path.join(__dirname, '..', 'qr.txt');
  let pairingNumber = (process.env.PAIRING_NUMBER || config.PAIRING_NUMBER || '').replace(/\D/g, '');
  let pairingAsked = !!pairingNumber;
  let sessionReset = false;
  let wasConnected = false;
  let skippedKeysRemoved = false;

  function isLinked(creds) {
    return !!(creds.registered || creds.account);
  }

  function confirmWithEnter(rl) {
    return new Promise((resolve) => {
      const done = (ok) => {
        rl.off('line', onLine);
        rl.off('SIGINT', onCancel);
        resolve(ok);
      };
      const onLine = () => done(true);
      const onCancel = () => {
        rl.setPrompt('');
        rl.write(null, { ctrl: true, name: 'u' });
        done(false);
      };
      rl.on('line', onLine);
      rl.on('SIGINT', onCancel);
      rl.setPrompt('Presiona Enter para confirmar o Ctrl + C para escribirlo otra vez. ');
      rl.prompt();
    });
  }

  function askPairingNumber() {
    if (!process.stdin.isTTY) return Promise.resolve('');
    const readline = require('readline');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const question = (q) => new Promise((resolve) => rl.question(q, (a) => resolve(String(a || '').trim())));
    const askMode = async () => {
      console.log('\n¿Cómo quieres vincular el bot?');
      console.log('1. Con código');
      console.log('2. Con QR');
      const mode = await question('Escribe 1 o 2: ');
      if (mode === '1' || mode === '2') return mode;
      console.log('Opción no válida.');
      return askMode();
    };
    const askNumber = async () => {
      console.log('\nEscribe el número de WhatsApp del bot todo junto, sin espacios y con el código de país.');
      console.log('Ejemplo: 50212345678 o +50212345678.');
      const num = (await question('Número: ')).replace(/\D/g, '');
      if (num.length >= 8 && num.length <= 15) return confirmNumber(num);
      console.log('Número no válido. Escríbelo todo junto con el código de país, por ejemplo 50212345678 o +50212345678.');
      return askNumber();
    };
    const confirmNumber = async (num) => {
      console.log(`\n¿Estás seguro de que +${num} es el número que vas a vincular?`);
      console.log('Si te equivocaste, el código no va a funcionar y vas a tener que cerrar el bot y empezar otra vez.');
      return (await confirmWithEnter(rl)) ? num : askNumber();
    };
    return askMode()
      .then((mode) => (mode === '1' ? askNumber() : ''))
      .finally(() => rl.close());
  }

  function askOwnerNumber() {
    if (!process.stdin.isTTY || OWNERS.length) return Promise.resolve();
    const readline = require('readline');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    console.log('\nAhora escribe TU número personal, el del dueño del bot. No es para vincular: sirve para que el bot te reconozca y puedas usar los comandos de dueño.');
    console.log('Después de esto aparece el QR o el código para vincular.');
    console.log('Escríbelo todo junto, sin espacios y con el código de país. Ejemplo: 50212345678 o +50212345678.');
    const ask = () => new Promise((resolve) => {
      rl.question('Número del dueño: ', (answer) => {
        const num = String(answer || '').replace(/\D/g, '');
        if (!num) return resolve(ask());
        if (num.length < 8 || num.length > 15) {
          console.log('Número no válido. Escríbelo todo junto con el código de país, por ejemplo 50212345678 o +50212345678.');
          return resolve(ask());
        }
        resolve(confirm(num));
      });
    });
    const confirm = async (num) => {
      console.log(`\n¿Estás seguro de que +${num} es tu número de WhatsApp?`);
      console.log('Si no es tu número, el bot no te va a reconocer como dueño y vas a tener que esperar entre comandos como los demás.');
      console.log('Además, la persona que tenga ese número podrá usar el bot sin límites.');
      if (!(await confirmWithEnter(rl))) return ask();
      try {
        addOwner(num);
        console.log('Dueño guardado.');
      } catch (e) {
        console.log(`No se pudo guardar el dueño: ${e.message}`);
      }
    };
    return ask().finally(() => rl.close());
  }

  const DEBUG_RECEIVE = process.env.BOT_DEBUG_RECEIVE === '1';
  let connectionInProgress = false;
  let reconnectTimer = null;
  let reconnectAttempts = 0;

  function scheduleReconnect() {
    if (reconnectTimer) return;
    const delay = Math.min(5000 * (2 ** reconnectAttempts), 5 * 60 * 1000);
    reconnectAttempts++;
    logger.info(`Nuevo intento de conexión en ${Math.round(delay / 1000)} segundos.`);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectToWhatsApp();
    }, delay);
  }

  const VERSION_TTL_MS = 60 * 60 * 1000;
  const VERSION_TIMEOUT_MS = 10 * 1000;
  let cachedVersion = null;

  async function waVersion(baileys, fetchLatestBaileysVersion) {
    if (cachedVersion && Date.now() - cachedVersion.at < VERSION_TTL_MS) return cachedVersion.version;
    const withTimeout = (promise) => {
      let timer;
      return Promise.race([
        promise.catch(() => null),
        new Promise((resolve) => { timer = setTimeout(resolve, VERSION_TIMEOUT_MS, null); }),
      ]).finally(() => clearTimeout(timer));
    };
    let latest = null;
    if (typeof baileys.fetchLatestWaWebVersion === 'function') {
      latest = await withTimeout(baileys.fetchLatestWaWebVersion({ signal: AbortSignal.timeout(VERSION_TIMEOUT_MS) }));
    }
    if (latest?.version && latest.isLatest !== false) {
      cachedVersion = { version: latest.version, at: Date.now() };
      return latest.version;
    }
    latest = await withTimeout(fetchLatestBaileysVersion());
    return latest?.version || null;
  }

  async function connectToWhatsApp() {
    if (connectionInProgress) return;
    connectionInProgress = true;

    try {
      const baileys = await loadBaileys();
      const {
        default: makeWASocket,
        useMultiFileAuthState,
        DisconnectReason,
        fetchLatestBaileysVersion,
        makeCacheableSignalKeyStore,
        Browsers,
        proto,
      } = baileys;

      const baileysLogger = pino({ level: 'silent' });
      const loadProfile = createLoadProfile();
      loadProfile.wrapLogger(baileysLogger);
      logUploadErrors(baileysLogger);
      watchConfirmations(baileysLogger);
      countConfirmations(baileysLogger);
      let { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
      if (!isLinked(state.creds) && !sessionReset) {
        sessionReset = true;
        discardPendingKeys();
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        ({ state, saveCreds } = await useMultiFileAuthState(AUTH_DIR));
      }
      if (!skippedKeysRemoved) {
        skippedKeysRemoved = true;
        removeSkippedKeyFiles(AUTH_DIR);
      }
      if (!isLinked(state.creds) && !pairingAsked) {
        pairingAsked = true;
        pairingNumber = await askPairingNumber();
        await askOwnerNumber();
      }
      const version = await waVersion(baileys, fetchLatestBaileysVersion);
      let opened = false;

      const linked = isLinked(state.creds);
      const browser = ['Nexus', ...Browsers.ubuntu('Chrome').slice(1)];
      logger.info('[WhatsApp] Dispositivo configurado: Nexus | ' + (linked ? 'sesión guardada; conectando.' : 'sin sesión; esperando vinculación.'));
      const currentSock = makeWASocket({
        ...(version ? { version } : {}),
        browser,
        logger: baileysLogger,
        fetchAgent: uploadAgent,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(useKeyWriteBehind(state.keys), baileysLogger),
        },
        connectTimeoutMs: 60000,
        markOnlineOnConnect: false,
        syncFullHistory: false,
        shouldIgnoreJid: jid => !!jid && (jid.endsWith('@broadcast') || jid.endsWith('@newsletter')),
        getMessage: async () => undefined,
        cachedGroupMetadata: jid => cachedGroupMetadata(jid, currentSock),
      });
      const session = runtime.session;
      installSendLimiter(currentSock, run => withConnectedSocket(session, run));
      trackSentMessages(currentSock);
      adminGroup.attach(currentSock);
      installGroupCache(currentSock);
      installPendingProgress(currentSock);
      installOfflineBatch(currentSock);
      loadProfile.install(currentSock);
      session.sock = currentSock;

      if (DEBUG_RECEIVE) {
        currentSock.ws.prependOnceListener('close', code => {
          logger.info(`Cierre WebSocket de WhatsApp. Código: ${code ?? 'desconocido'}.`);
        });
      }

      currentSock.ev.on('creds.update', saveCreds);
      currentSock.ev.on('call', calls=>{
        if(currentSock!==runtime.session.sock||!session.connected)return;
        void callPolicy.onCalls(currentSock,calls,{isActive:()=>currentSock===runtime.session.sock&&session.connected,onRejected:async event=>{
          if(currentSock!==runtime.session.sock||!session.connected)return;
          const dest=await adminGroup.destination(currentSock);if(!dest)return;
          let name=session.contactNames.lookup(event.from,event.phone);
          if(!name)for(const id of [event.from,event.phone]){try{name=await getOwnerLabel(id);}catch{}if(name)break;}
          if(currentSock!==runtime.session.sock||!session.connected)return;
          const text=callRejectionNotice({...event,name});if(!text)return;
          const sent=await adminGroup.send(currentSock,{text},dest);
          rememberAssistantReply(dest,sent.key.id,'text');
        }}).catch(()=>logger.warn('[Llamadas] No se verificó el modo o el origen; no se rechazó.'));
      });

      let pairingCode = '';
      let codeRequested = false;
      let pairingShown = false;
      const showPairingCode = async () => {
        codeRequested = true;
        try {
          const code = (await currentSock.requestPairingCode(pairingNumber)).match(/.{1,4}/g).join('-');
          if (currentSock !== runtime.session.sock) return;
          pairingCode = code;
          pairingShown = true;
          console.log(`\nCódigo de vinculación: ${code}`);
          console.log('Ponlo en WhatsApp: Dispositivos vinculados > Vincular un dispositivo > Vincular con el número de teléfono.');
          console.log('Dura unos 2 minutos. Si vence, aquí sale otro.');
          console.log('No cierres el bot hasta que diga "Bot Conectado".');
          const startCmd = 'reinicia el servidor con npm start o node index.js';
          console.log(`¿Código no válido? Revisa el número configurado. Para cambiarlo, cierra con Ctrl+C y ${startCmd}.`);
          logger.info('[WhatsApp] Código de vinculación generado. Pendiente de autorización en el teléfono.');
        } catch (e) {
          logger.warn(`No se pudo pedir el código (${e.message}). Reintentando en 5 segundos.`);
          setTimeout(() => {
            if (currentSock === runtime.session.sock && !isLinked(state.creds)) showPairingCode();
          }, 5000);
        }
      };

      currentSock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
        if (currentSock !== runtime.session.sock) return;
        if (qr && pairingNumber) {
          if (!codeRequested && !isLinked(state.creds)) showPairingCode();
        } else if (qr) {
          pairingShown = true;
          qrcode.generate(qr, { small: true });
          try { fs.writeFileSync(QR_FILE, qr); } catch {}
          logger.info('QR nuevo listo para escanear (qr.txt).');
        }

        if (connection === 'close') {
          session.connected = false;
          if (!opened) cachedVersion = null;
          const error = lastDisconnect?.error;
          const code = error?.output?.statusCode ?? error?.data?.reason ?? error?.statusCode;
          updateConnection(false,code);
          const loggedOut = code === DisconnectReason.loggedOut;
          const disconnectMessage = `[WhatsApp] Conexión cerrada | código: ${code ?? 'desconocido'} | detalle: ${error?.message || 'sin detalle'}.`;
          if (code === DisconnectReason.restartRequired) logger.info('[WhatsApp] Reinicio de conexión solicitado por WhatsApp; se conservará la sesión.');
          else logger.warn(disconnectMessage);
          if (code === 403) logger.error('[WhatsApp] Acceso rechazado (403). Revisa el estado de la cuenta en WhatsApp.');
          if (loggedOut) {
            runtime.session = newCommandSession();
            wakeSession(session);
            if (wasConnected) {
              logger.error('WhatsApp cerró la sesión del bot. Hay que vincularlo otra vez.');
            } else {
              logger.error('La vinculación no se completó y WhatsApp cerró la sesión.');
              console.log('Suele pasar si el bot se cerró mientras WhatsApp cargaba o si falló el internet. Vamos a intentarlo otra vez.');
              console.log('Si vuelve a pasar, vincula con QR escaneándolo desde otro celular o la computadora.');
            }
            discardPendingKeys();
            try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch {}
            sessionReset = true;
            wasConnected = false;
            pairingAsked = !!(process.env.PAIRING_NUMBER || config.PAIRING_NUMBER);
            if (!pairingAsked) pairingNumber = '';
            reconnectAttempts = 0;
            scheduleReconnect();
            return;
          }

          // Otra copia abrió esta misma sesión. Si se reconecta, las dos se quitan la sesión sin parar
          if (code === DisconnectReason.connectionReplaced) {
            runtime.session = newCommandSession();
            wakeSession(session);
            logger.error('Otra copia del bot abrió esta misma sesión, así que esta se detiene.');
            console.log('Cierra la otra copia y vuelve a abrir el bot si quieres usar esta.');
            return;
          }

          if (code === DisconnectReason.restartRequired) reconnectAttempts = 0;

          if (pairingShown && !isLinked(state.creds)) {
            reconnectAttempts = 0;
            if (pairingCode) console.log('\nEl código anterior ya no sirve. En unos segundos sale otro.');
          }
          scheduleReconnect();
          currentSock.ev.flush();
        }

        if (connection === 'open') {
          opened = true;
          session.connected = true;
          updateConnection(true);
          wakeSession(session);
          wasConnected = true;
          reconnectAttempts = 0;
          if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
          try { fs.unlinkSync(QR_FILE); } catch {}
          logger.info('[WhatsApp] Bot Conectado | sesión activa.');
          logger.info('[IA] Chat privado habilitado según el modo del propietario | memoria y recados sujetos a permisos.');
          // Sincroniza el estado visible una vez al conectar; el módulo evita reintentos repetidos.
          (async () => { try { await updateAssistantProfileStatus(currentSock, await isChatbotEnabled(), logger); } catch (error) { logger.warn(`No se pudo consultar el estado del chatbot para la biografía: ${error.message}`); } })();
          startTempCleaner();
        }
      });

      attachReceiver(currentSock, session, proto, DEBUG_RECEIVE);
    } catch (error) {
      logger.error(`No se pudo iniciar la conexión: ${error?.stack || error}`);
      scheduleReconnect();
    } finally {
      connectionInProgress = false;
    }
  }

  return { connectToWhatsApp };
};
