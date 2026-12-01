'use strict';
const EventEmitter = require('events');

/* Almacén en memoria: para probar en tu computador/teléfono (se borra al reiniciar). */
function memoryStore() {
  const kv = new Map(), logs = new Map(), seq = new Map(), bus = new EventEmitter(); bus.setMaxListeners(0);
  const alive = k => { const e = kv.get(k); if (e && e.exp && e.exp < Date.now()) { kv.delete(k); return null; } return e; };
  return {
    kind: 'memory',
    async get(k) { const e = alive(k); return e ? e.v : null; },
    async set(k, v, ttl) { kv.set(k, { v, exp: ttl ? Date.now() + ttl * 1000 : 0 }); },
    async del(k) { kv.delete(k); },
    async incr(k, ttl) { const e = alive(k), n = (e ? e.v : 0) + 1; kv.set(k, { v: n, exp: e ? e.exp : ttl ? Date.now() + ttl * 1000 : 0 }); return n; },
    async decr(k) { const e = alive(k), n = Math.max(0, (e ? e.v : 0) - 1); kv.set(k, { v: n, exp: 0 }); return n; },
    async delLog(k) { logs.delete(k); },
    async add(k, item) { const i = (seq.get(k) || 0) + 1; seq.set(k, i); const l = logs.get(k) || []; l.push({ ...item, i }); if (l.length > 500) l.shift(); logs.set(k, l); return i; },
    async since(k, i) { return (logs.get(k) || []).filter(e => e.i > i); },
    async last(k) { return seq.get(k) || 0; },
    async notify(ch) { bus.emit(ch); },
    async waitFor(ch, ms, check) {
      let off, tm;
      const got = new Promise(r => { off = () => r(); bus.once(ch, off); tm = setTimeout(r, ms); });
      try { const first = await check(); if (first) return first; await got; return await check(); }
      finally { clearTimeout(tm); bus.removeListener(ch, off); }
    }
  };
}

/* Almacén Upstash Redis: el que se usa en Vercel (las funciones no guardan memoria entre peticiones). */
function upstashStore(url, token) {
  const { Redis } = require('@upstash/redis');
  const r = new Redis({ url, token });
  const parse = m => typeof m === 'string' ? JSON.parse(m) : m;
  return {
    kind: 'upstash',
    get: k => r.get(k),
    set: (k, v, ttl) => ttl ? r.set(k, v, { ex: ttl }) : r.set(k, v),
    del: k => r.del(k),
    async incr(k, ttl) { const n = await r.incr(k); if (n === 1 && ttl) await r.expire(k, ttl); return n; },
    async decr(k) { const n = await r.decr(k); if (n < 0) { await r.set(k, 0); return 0; } return n; },
    async delLog(k) { await r.del(k); await r.del(k + ':seq'); },
    async add(k, item) {
      const i = await r.incr(k + ':seq');
      await r.zadd(k, { score: i, member: JSON.stringify({ ...item, i }) });
      if (i % 50 === 0) { await r.zremrangebyscore(k, 0, i - 500); await r.expire(k, 604800); await r.expire(k + ':seq', 604800); }
      return i;
    },
    async since(k, i) { return (await r.zrange(k, i + 1, '+inf', { byScore: true })).map(parse); },
    async last(k) { return +(await r.get(k + ':seq')) || 0; },
    notify: ch => r.publish(ch, '1'),
    async waitFor(ch, ms, check) {
      let sub, tm, off;
      const got = new Promise(res => { off = res; tm = setTimeout(res, ms); });
      try {
        sub = r.subscribe(ch); sub.on('message', () => off()); sub.on('error', () => off());   // primero suscribirse, luego revisar (así no se pierde nada)
        const first = await check(); if (first) return first;
        await got; return await check();
      } finally { clearTimeout(tm); try { sub && sub.unsubscribe(); } catch (e) {} }
    }
  };
}
module.exports = { memoryStore, upstashStore };
