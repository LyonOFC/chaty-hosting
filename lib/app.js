'use strict';
const crypto = require('crypto');
const cfgDefault = require('../config');
const { memoryStore, upstashStore } = require('../store');

class E extends Error { constructor(m, c = 400) { super(m); this.code = c; } }
const now = () => Math.floor(Date.now() / 1000);
const digits = s => String(s || '').replace(/\D/g, '');
const hex = n => crypto.randomBytes(n).toString('hex');
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest('base64url');
const same = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };

const START_OK = /^(npm start|npm run [A-Za-z0-9:_-]{1,40}|node [A-Za-z0-9_.\/-]{1,80})$/;
const REPO_OK = /^https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?\/?$/;
const RESERVED = /^(PATH|HOME|SHELL|USER|NODE_OPTIONS|CHATY_BAILS_SERVER|RUNNER_KEY|HOST_SECRET|LD_.*|npm_.*|NPM_.*|GIT_.*)$/;
const isChaty = v => /chaty-?bail(s|eys)?|chaty-baileys/i.test(String(v));

/** ¿El bot usa chaty-bails? Si usa la Baileys original de WhatsApp, se rechaza. */
function checkBails(pkg) {
  if (!pkg || typeof pkg !== 'object') return { ok: false, reason: 'El package.json no es válido.' };
  const deps = { ...pkg.optionalDependencies, ...pkg.devDependencies, ...pkg.dependencies };
  const names = Object.keys(deps);
  const real = names.filter(k => /baileys|whatsapp-web|wa-?automate|venom|open-wa/i.test(k) && k !== 'chaty-bails' && !isChaty(deps[k]));
  if (real.length) return { ok: false, reason: 'Este bot usa ' + real.join(', ') + ' (WhatsApp original). Cámbialo por chaty-bails: "@whiskeysockets/baileys": "npm:chaty-bails@^1.0.0".' };
  if (!(names.includes('chaty-bails') || names.some(k => isChaty(deps[k])))) return { ok: false, reason: 'No encontré chaty-bails en las dependencias del package.json. Agrega chaty-bails (o el alias de Baileys apuntando a chaty-bails).' };
  if (!(pkg.scripts && pkg.scripts.start) && !pkg.main) return { ok: false, reason: 'Falta "scripts.start" en el package.json.' };
  return { ok: true };
}

/** Descarga el package.json del repo (solo repos públicos). */
async function fetchPkgDefault(repoUrl, branch, dir) {
  const m = REPO_OK.exec(repoUrl);
  const tryBranches = branch ? [branch] : ['main', 'master'];
  if (branch === 'main') tryBranches.push('master');
  for (const br of tryBranches) {
    const u = `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${encodeURIComponent(br)}/${dir ? dir.split('/').map(encodeURIComponent).join('/') + '/' : ''}package.json`;
    const r = await fetch(u, { signal: AbortSignal.timeout(10000) }).catch(() => null);
    if (r && r.ok) { try { return { pkg: JSON.parse(await r.text()), branch: br }; } catch (e) { throw new E('El package.json del repositorio no es un JSON válido.'); } }
  }
  throw new E('No pude leer el package.json. ¿El repositorio es público y la rama/carpeta son correctas?');
}

function createApp(cfg = cfgDefault, store) {
  store = store || (cfg.UPSTASH_URL && cfg.UPSTASH_TOKEN ? upstashStore(cfg.UPSTASH_URL, cfg.UPSTASH_TOKEN) : memoryStore());
  const fetchPkg = cfg.fetchPkg || fetchPkgDefault;
  const UI = cfg.ui || require('./ui');

  const rl = async (key, max, ttl) => { if (await store.incr('rl:' + key, ttl) > max) throw new E('Demasiados intentos. Espera unos minutos.', 429); };
  const need = k => { if (!cfg[k]) throw new E('Falta configurar ' + k + ' en el servidor', 503); return cfg[k]; };
  const ipOf = req => String((req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')).split(',')[0].trim().slice(0, 45);

  /* ---- Chaty ---- */
  async function chaty(a, body) {
    let r; try { r = await fetch(String(cfg.CHATY_URL).replace(/\/$/, '') + '/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a, secret: need('HOST_SECRET'), ...body }), signal: AbortSignal.timeout(12000) }); }
    catch (e) { throw new E('No pude conectar con Chaty', 502); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new E(r.status === 404 ? 'not_found' : (j.err || 'Error de Chaty'), r.status === 404 ? 404 : 502);
    return j;
  }

  /* ---- sesiones firmadas (no dependen de la base de datos) ---- */
  const mkToken = phone => { const p = Buffer.from(JSON.stringify({ p: phone, e: now() + 14 * 86400 })).toString('base64url'); return p + '.' + hmac(need('SESSION_SECRET'), p); };
  function authPhone(req) {
    const m = /^Bearer\s+([\w-]+)\.([\w-]+)$/.exec(req.headers.authorization || '');
    if (!m || !same(hmac(need('SESSION_SECRET'), m[1]), m[2])) throw new E('auth', 401);
    let d; try { d = JSON.parse(Buffer.from(m[1], 'base64url').toString()); } catch (e) { throw new E('auth', 401); }
    if (!d.p || d.e < now()) throw new E('auth', 401); return d.p;
  }
  const pubUser = u => ({ phone: u.phone, name: u.name, created: u.created, max: cfg.MAX_SERVERS_USER });
  const getUser = async phone => { const u = await store.get('hu:' + phone); if (!u) throw new E('auth', 401); return u; };
  const pubSrv = s => ({ id: s.id, name: s.name, type: s.type, status: s.status || 'offline', repo: s.repo || '', branch: s.branch || '', dir: s.dir || '', start: s.start || 'npm start', env: s.userEnv || {}, created: s.created, ts: s.ts || 0 });
  async function ownSrv(phone, sid) { const s = await store.get('hs:' + String(sid || '')); if (!s || s.owner !== phone) throw new E('Servidor no encontrado', 404); return s; }

  /* ---- comandos hacia el runner (firmados: aunque alguien toque la base, no puede mandar órdenes) ---- */
  const runnerOnline = async () => !!(await store.get('hrun:main'));
  async function runCmd(kind, sid, args = {}, wait = 0) {
    const cid = hex(6), c = JSON.stringify({ cid, kind, sid, t: now(), ...args });
    await store.add('hq:main', { c, sig: hmac(need('RUNNER_KEY'), c) });
    await store.notify('hqn:main');
    if (!wait) return { cid };
    const res = await store.waitFor('hrc:' + cid, wait * 1000, () => store.get('hrr:' + cid));
    if (!res) throw new E('El motor de ejecución no responde. ¿Está encendido el runner?', 504);
    return res;
  }
  const needRunner = async () => { if (!(await runnerOnline())) throw new E('El motor de ejecución está apagado. Inténtalo en un momento.', 503); };

  const A = {
    /* ===== cuenta ===== */
    async h_lookup(b, req) {
      const phone = digits(b.phone); if (phone.length < 8 || phone.length > 15) throw new E('Número inválido');
      await rl('lk:' + ipOf(req), 40, 600);
      try { const r = await chaty('host_lookup', { phone }); return { found: true, name: r.name }; }
      catch (e) { if (e.message === 'not_found') return { found: false }; throw e; }
    },
    async h_code(b, req) {
      const phone = digits(b.phone); if (phone.length < 8 || phone.length > 15) throw new E('Número inválido');
      need('SESSION_SECRET'); await rl('cd:' + phone, 3, 600); await rl('cdip:' + ipOf(req), 20, 600);
      const code = String(crypto.randomInt(100000, 1000000));
      await store.set('hc:' + phone, { h: hmac(need('SESSION_SECRET'), phone + ':' + code), tries: 0 }, 300);
      try { await chaty('host_code', { phone, code }); }
      catch (e) { await store.del('hc:' + phone); throw new E(e.message === 'not_found' ? 'Ese número no está en Chaty' : e.message, e.code === 404 ? 404 : 502); }
      return { ok: 1 };
    },
    async h_verify(b, req) {
      const phone = digits(b.phone), code = String(b.code || '').replace(/\D/g, '');
      await rl('vf:' + ipOf(req), 30, 600);
      const c = await store.get('hc:' + phone); if (!c) throw new E('El código venció. Pide uno nuevo.', 410);
      if (c.tries >= 5) { await store.del('hc:' + phone); throw new E('Demasiados intentos. Pide un código nuevo.', 429); }
      if (!same(c.h, hmac(need('SESSION_SECRET'), phone + ':' + code))) { await store.set('hc:' + phone, { ...c, tries: c.tries + 1 }, 300); throw new E('Código incorrecto', 403); }
      await store.del('hc:' + phone);
      const r = await chaty('host_lookup', { phone });
      let u = await store.get('hu:' + phone);
      u = u ? { ...u, name: r.name } : { phone, name: r.name, created: now(), servers: [] };
      await store.set('hu:' + phone, u);
      return { token: mkToken(phone), user: pubUser(u) };
    },
    async h_me(b, req) {
      const phone = authPhone(req), u = await getUser(phone);
      const servers = (await Promise.all(u.servers.map(id => store.get('hs:' + id)))).filter(Boolean).map(pubSrv);
      return { user: pubUser(u), servers, runner: await runnerOnline() };
    },

    /* ===== servidores ===== */
    async s_create(b, req) {
      const phone = authPhone(req), u = await getUser(phone);
      const name = String(b.name || '').trim();
      if (!/^[\p{L}\p{N} ._-]{1,30}$/u.test(name)) throw new E('Ponle un nombre al servidor (hasta 30 letras o números)');
      if (b.type !== 'chaty') throw new E('Ese tipo de servidor aún no está disponible');
      if (u.servers.length >= cfg.MAX_SERVERS_USER) throw new E('Llegaste al máximo de ' + cfg.MAX_SERVERS_USER + ' servidores');
      if (cfg.MAX_SERVERS_GLOBAL) { const n = await store.incr('hcount'); if (n > cfg.MAX_SERVERS_GLOBAL) { await store.decr('hcount'); throw new E('Chaty Host está lleno por ahora. Inténtalo más tarde.', 503); } }
      else await store.incr('hcount');
      const s = { id: hex(5), owner: phone, name, type: 'chaty', status: 'offline', created: now() };
      await store.set('hs:' + s.id, s); u.servers.push(s.id); await store.set('hu:' + phone, u);
      return { server: pubSrv(s) };
    },
    async s_get(b, req) { const s = await ownSrv(authPhone(req), b.sid); return { server: pubSrv(s), runner: await runnerOnline() }; },
    async s_delete(b, req) {
      const phone = authPhone(req), s = await ownSrv(phone, b.sid), u = await getUser(phone);
      await runCmd('destroy', s.id).catch(() => {});
      u.servers = u.servers.filter(x => x !== s.id); await store.set('hu:' + phone, u);
      await store.del('hs:' + s.id); await store.delLog('sl:' + s.id); await store.decr('hcount');
      return { ok: 1 };
    },
    async s_startup(b, req) {
      const phone = authPhone(req), s = await ownSrv(phone, b.sid);
      const repo = String(b.repo || '').trim();
      if (!(cfg.allowAnyRepo ? repo : REPO_OK.test(repo))) throw new E('Pon el link del repositorio de GitHub, por ejemplo https://github.com/usuario/mi-bot');
      const dir = String(b.dir || '').trim().replace(/^\/+|\/+$/g, '');
      if (dir && !/^[A-Za-z0-9_.\/-]{1,80}$/.test(dir) || dir.split('/').includes('..')) throw new E('Carpeta inválida');
      const start = String(b.start || 'npm start').trim();
      if (!START_OK.test(start)) throw new E('Comando de inicio no permitido. Usa npm start, npm run nombre o node archivo.js');
      const userEnv = {}; let n = 0;
      for (const line of String(b.env || '').split('\n')) {
        const t = line.trim(); if (!t || t[0] === '#') continue;
        const i = t.indexOf('='), k = t.slice(0, i).trim(), v = t.slice(i + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
        if (i < 1 || !/^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(k)) throw new E('Variable inválida: ' + t.slice(0, 30));
        if (RESERVED.test(k)) throw new E('La variable ' + k + ' no se puede cambiar');
        if (v.length > 500 || ++n > 30) throw new E('Demasiadas variables o muy largas');
        userEnv[k] = v;
      }
      /* verificación: ¿combina con chaty-bails? */
      const { pkg, branch } = await fetchPkg(repo, String(b.branch || 'main').trim().slice(0, 60), dir);
      const chk = checkBails(pkg);
      if (!chk.ok) return { ok: false, reason: chk.reason };
      await needRunner();
      const changed = !s.repo || s.repo !== repo || s.branch !== branch || (s.dir || '') !== dir;
      const env = { BOT_NUMBER: phone, CHATY_BAILS_SERVER: cfg.BAILS_SERVER, SERVER_NAME: s.name, ...userEnv };
      Object.assign(s, { repo, branch, dir, start, userEnv, status: changed ? 'installing' : s.status, ts: now() });
      await store.set('hs:' + s.id, s);
      if (changed) await runCmd('install', s.id, { repo, branch, dir, start, env });
      else await runCmd('config', s.id, { start, env });
      return { ok: true, installing: changed, name: pkg.name || '' };
    },
    async s_power(b, req) {
      const s = await ownSrv(authPhone(req), b.sid);
      if (!['start', 'stop', 'restart', 'update', 'kill'].includes(b.op)) throw new E('Acción inválida');
      if (!s.repo) throw new E('Primero instala tu bot en la pestaña Startup');
      await needRunner();
      if (b.op === 'update') { s.status = 'installing'; await store.set('hs:' + s.id, s); }
      await runCmd(b.op, s.id); return { ok: 1 };
    },
    async s_stdin(b, req) {
      const s = await ownSrv(authPhone(req), b.sid); const line = String(b.line || '').slice(0, 300);
      if (!line) throw new E('Escribe algo'); await needRunner(); await runCmd('stdin', s.id, { line }); return { ok: 1 };
    },
    async s_logs(b, req) {
      const s = await ownSrv(authPhone(req), b.sid), since = +b.since || 0;
      const items = await store.since('sl:' + s.id, since);
      return { lines: items.flatMap(x => x.l), last: items.length ? items[items.length - 1].i : since, status: s.status || 'offline' };
    },
    async s_files(b, req) { const s = await ownSrv(authPhone(req), b.sid); await needRunner(); return runCmd('ls', s.id, { path: String(b.path || '') }, 9); },
    async s_file(b, req) { const s = await ownSrv(authPhone(req), b.sid); await needRunner(); return runCmd('read', s.id, { path: String(b.path || '') }, 9); },
    async s_rm(b, req) { const s = await ownSrv(authPhone(req), b.sid); await needRunner(); return runCmd('rm', s.id, { path: String(b.path || '') }, 9); },

    /* ===== runner (clave RUNNER_KEY) ===== */
    async rn_poll(b) {
      if (!same(b.key || '', need('RUNNER_KEY'))) throw new E('No autorizado', 403);
      await store.set('hrun:main', 1, 75);
      if (b.since === -1) return { commands: [], last: await store.last('hq:main') };
      const since = +b.since || 0, wait = Math.max(0, Math.min(+b.wait || 20, cfg.POLL_MAX_S));
      const check = async () => { const l = await store.since('hq:main', since); return l.length ? l.slice(0, 20) : null; };
      const items = (await store.waitFor('hqn:main', wait * 1000, check)) || [];
      return { commands: items.map(x => ({ c: x.c, sig: x.sig })), last: items.length ? items[items.length - 1].i : since };
    },
    async rn_result(b) {
      if (!same(b.key || '', need('RUNNER_KEY'))) throw new E('No autorizado', 403);
      const cid = String(b.cid || '').slice(0, 20); await store.set('hrr:' + cid, b.result || { ok: 1 }, 120); await store.notify('hrc:' + cid); return { ok: 1 };
    },
    async rn_logs(b) {
      if (!same(b.key || '', need('RUNNER_KEY'))) throw new E('No autorizado', 403);
      const sid = String(b.sid || ''); if (!(await store.get('hs:' + sid))) return { ok: 0 };
      const l = (Array.isArray(b.lines) ? b.lines : []).slice(0, 100).map(x => ({ t: +x.t || now(), s: String(x.s || 'out').slice(0, 4), x: String(x.x || '').slice(0, 2000) }));
      if (l.length) await store.add('sl:' + sid, { l }); return { ok: 1 };
    },
    async rn_status(b) {
      if (!same(b.key || '', need('RUNNER_KEY'))) throw new E('No autorizado', 403);
      const s = await store.get('hs:' + String(b.sid || '')); if (!s) return { ok: 0 };
      s.status = String(b.status || 'offline').slice(0, 12); s.ts = now(); await store.set('hs:' + s.id, s); return { ok: 1 };
    }
  };

  const send = (res, code, o, type = 'application/json; charset=utf-8') => { res.statusCode = code; res.setHeader('Content-Type', type); res.setHeader('Cache-Control', 'no-store'); res.end(typeof o === 'string' ? o : JSON.stringify(o)); };
  const readBody = async req => {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
    let n = 0; const ch = [];
    for await (const c of req) { n += c.length; if (n > 262144) throw new E('Mensaje muy grande', 413); ch.push(c); }
    try { return JSON.parse(Buffer.concat(ch).toString('utf8') || '{}'); } catch (e) { throw new E('JSON inválido'); }
  };
  const handler = async (req, res) => {
    // No depende de la ruta (Vercel puede reescribirla): GET = estado, POST = API
    if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
    // un navegador (Accept: text/html) recibe la página; cualquier otra cosa recibe el estado en JSON
    if (req.method === 'GET' && /text\/html/.test(req.headers.accept || '')) return send(res, 200, UI, 'text/html; charset=utf-8');
    if (req.method === 'GET' || req.method === 'HEAD') return send(res, 200, { ok: 1, name: 'chaty-host', store: store.kind, ready: !!(cfg.HOST_SECRET && cfg.RUNNER_KEY && cfg.SESSION_SECRET) });
    if (req.method !== 'POST') return send(res, 404, { err: 'No encontrado' });
    try {
      const b = await readBody(req), f = Object.prototype.hasOwnProperty.call(A, b.a) && A[b.a];
      if (!f) throw new E('Acción desconocida');
      send(res, 200, await f(b, req));
    } catch (e) { if (!e.code) console.error(e); send(res, e.code || 500, { err: e.code ? e.message : 'Error del servidor' }); }
  };
  handler.store = store;
  return handler;
}
module.exports = { createApp, checkBails, hmac };
