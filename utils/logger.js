const { formatConsole, consoleVisible } = require('./serverConsole');
const winston = require('winston');
const path = require('path');
const fs = require('fs');

const logsDir = path.join(__dirname, '..', 'logs');

if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });

const fileOpts = { maxsize: 5242880, maxFiles: 5 };

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.json()
  ),
  transports: [
    new winston.transports.File({ ...fileOpts, filename: path.join(logsDir, 'error.log'), level: 'error' }),
    new winston.transports.File({ ...fileOpts, filename: path.join(logsDir, 'combined.log') }),
    new winston.transports.Console({
      level: ['warn', 'error'].includes(process.env.NEXUS_CONSOLE_LEVEL) ? process.env.NEXUS_CONSOLE_LEVEL : 'info',
      format: winston.format.combine(
        winston.format((info) => (consoleVisible(info) ? info : false))(),
        winston.format.printf(info => formatConsole(info))
      ),
    }),
  ],
});

function describe(v) {
  if (v instanceof Error) return v.stack || v.message;
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

for (const level of ['error', 'warn', 'info', 'debug']) {
  const original = logger[level].bind(logger);
  logger[level] = (msg, ...rest) => {
    if (!rest.length) return original(msg);
    const head = msg instanceof Error ? (msg.stack || msg.message) : String(msg);
    return original(`${head} ${rest.map(describe).join(' ')}`);
  };
}

module.exports = logger;
