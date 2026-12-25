const fecha = () => new Date().toISOString();

export const log = {
  ok: (...m) => console.log(`[${fecha()}] [NEXUS] ✅`, ...m),
  info: (...m) => console.log(`[${fecha()}] [NEXUS] ℹ️`, ...m),
  bot: (...m) => console.log(`[${fecha()}] [BOT] 🤖`, ...m),
  warn: (...m) => console.warn(`[${fecha()}] [NEXUS] ⚠️`, ...m),
  error: (...m) => console.error(`[${fecha()}] [NEXUS] ❌`, ...m)
};
