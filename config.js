// Configuración de Chaty Host. Las variables de entorno de Vercel, si existen, tienen prioridad.
const env = process.env;
module.exports = {
  UPSTASH_URL: env.UPSTASH_REDIS_REST_URL || 'https://humble-polecat-222785.upstash.io',
  UPSTASH_TOKEN: env.UPSTASH_REDIS_REST_TOKEN || 'gQAAAAAAA2ZBAAIgcDExYWIyZGNkZGY1NzI0MmFmOTBiYzIzNTdjNjAyMzUyZQ',
  CHATY_URL: env.CHATY_URL || 'https://chaty-weld.vercel.app',          // tu app Chaty
  BAILS_SERVER: env.BAILS_SERVER || 'https://chaty-baileys.vercel.app', // la API Baileys
  HOST_SECRET: env.HOST_SECRET || 'c50fc04b9af628b03241dbe876a6a51edaaade9f',       // la misma que está en el config de Chaty
  RUNNER_KEY: env.RUNNER_KEY || 'a88006eddea1e723e40796ab5db5924ab8efebfc',         // la misma que usa el runner
  SESSION_SECRET: env.SESSION_SECRET || 'bb0cfd7bcb45b0fc3ce2c9d091d9996b7b885519', // firma las sesiones
  MAX_SERVERS_USER: +env.MAX_SERVERS_USER || 5,       // servidores por cuenta
  MAX_SERVERS_GLOBAL: +env.MAX_SERVERS_GLOBAL || 0,   // 0 = sin límite en total
  POLL_MAX_S: +env.POLL_MAX || 25
};
