'use strict';

// Las pruebas utilizan la plantilla incluso si hay credenciales locales.
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const base = pathToFileURL(path.resolve(__dirname, '..', 'config')).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const url = new URL(specifier, context.parentURL).href;
      if (url === base || url === base + '.js') return {url: base + '.example.js', shortCircuit: true};
    }
    return next(specifier, context);
  },
});
