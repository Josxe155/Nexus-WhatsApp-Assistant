'use strict';

const { initializeApp, getApps } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { Firestore } = require('@google-cloud/firestore');
const { GoogleAuth, JWT } = require('google-auth-library');

function createFirebaseClients(account, databaseURL) {
  const projectId = account.project_id;
  const key = account.private_key.replace(/\\n/g, '\n');
  const email = account.client_email;
  const databaseAuth = new JWT({
    email, key,
    scopes: ['https://www.googleapis.com/auth/firebase.database', 'https://www.googleapis.com/auth/userinfo.email'],
  });
  const app = getApps().find(instance => instance.name === 'nexus-server') || initializeApp({
    databaseURL,
    projectId,
    credential: {
      async getAccessToken() {
        const { access_token, expiry_date } = await databaseAuth.authorize();
        if (!access_token || !Number.isFinite(expiry_date)) throw new Error('Firebase no devolvió un token válido.');
        return { access_token, expires_in: Math.max(0, Math.floor((expiry_date - Date.now()) / 1000)) };
      },
    },
  }, 'nexus-server');
  const auth = new GoogleAuth({
    projectId,
    authClient: new JWT({ email, key, scopes: ['https://www.googleapis.com/auth/datastore'] }),
  });
  return { rtdb: getDatabase(app), firestore: new Firestore({ projectId, auth }) };
}
module.exports = { createFirebaseClients };
