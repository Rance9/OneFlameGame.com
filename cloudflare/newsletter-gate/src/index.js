// The One Flame newsletter gate: a Cloudflare Worker that receives sign-ups from OneFlameGame.com.
// Each sign-up must come from the site, pass Cloudflare Turnstile and stay within hard limits before the
// address goes to Buttondown, which keeps the list and sends the double opt-in email.
// Email and IP addresses are never stored here: the limits count keyed hashes of them, kept two days at most.

const HOUR = 3_600_000;
const DAY = 86_400_000;
const MAX_BODY = 4096;
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const BUTTONDOWN = 'https://api.buttondown.com/v1/subscribers';
// the Buttondown API version this code was written and tested against, sent with every request
const BUTTONDOWN_VERSION = '2026-11-10';
// the site's languages. The language of the page someone signed up on goes to Buttondown with the address, so the
// confirmation email comes in that language; anything else counts as English.
const LANGS = ['en', 'es', 'fr', 'de', 'it', 'pt-br', 'ru', 'ja'];

// Per visitor, per address and overall. Buttondown takes 100 API sign-ups a day by default, so the overall
// daily cap stays under that. Each can be overridden with a variable of the same name.
export const DEFAULT_LIMITS = {
  LIMIT_IP_PER_HOUR: 5,
  LIMIT_IP_PER_DAY: 10,
  LIMIT_EMAIL_PER_HOUR: 1,
  LIMIT_EMAIL_PER_DAY: 3,
  LIMIT_ALL_PER_HOUR: 20,
  LIMIT_ALL_PER_DAY: 90,
};

const list = (value) => String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const limit = (env, name) => {
  const n = Number(env[name]);
  return env[name] !== undefined && env[name] !== '' && Number.isFinite(n) && n >= 0 ? n : DEFAULT_LIMITS[name];
};

/** A plain, conservative check: one @, a sensible local part and a domain with a real-looking ending. */
export function validEmail(value) {
  if (typeof value !== 'string') return false;
  const email = value.trim();
  if (email.length < 6 || email.length > 254) return false;
  const at = email.indexOf('@');
  if (at < 1 || at !== email.lastIndexOf('@')) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return false;
  if (domain.length > 253) return false;
  return /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(domain);
}

async function keyedHash(secret, value) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(value)));
  return [...sig.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Reads the request body, refusing anything larger than MAX_BODY bytes. */
async function readBody(request) {
  const declared = Number(request.headers.get('Content-Length'));
  if (declared > MAX_BODY) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

function parseFields(text, contentType) {
  if ((contentType || '').includes('application/json')) {
    try {
      const j = JSON.parse(text);
      return j && typeof j === 'object' ? j : {};
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

/** Asks the Limits object to count these buckets; all of them are counted, or none if any is full. */
async function take(env, now, buckets) {
  const stub = env.LIMITS.get(env.LIMITS.idFromName('limits'));
  const r = await stub.fetch('https://limits/take', { method: 'POST', body: JSON.stringify({ now, buckets }) });
  return r.json();
}

async function verifyTurnstile(env, token, ip) {
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET ?? '');
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  form.append('idempotency_key', crypto.randomUUID());
  let res;
  try {
    res = await fetch(SITEVERIFY, { method: 'POST', body: form });
  } catch {
    return { ok: false, why: 'unreachable' };
  }
  if (!res.ok) return { ok: false, why: `status ${res.status}` };
  const j = await res.json().catch(() => ({}));
  if (!j.success) return { ok: false, why: (j['error-codes'] || []).join(',') || 'failed' };
  const hosts = list(env.ALLOWED_HOSTNAMES);
  if (hosts.length) {
    if (!hosts.includes(j.hostname)) return { ok: false, why: 'hostname' };
    if (j.action !== 'subscribe') return { ok: false, why: 'action' };
  }
  return { ok: true };
}

/** Adds the address to Buttondown, which sends the confirmation email. Returns ok, invalid or busy. */
async function addToButtondown(env, email, ip, lang) {
  if (!env.BUTTONDOWN_API_KEY) return 'busy';
  const payload = { email_address: email, metadata: { lang } };
  if (ip) payload.ip_address = ip;
  let res;
  try {
    res = await fetch(BUTTONDOWN, {
      method: 'POST',
      headers: { Authorization: `Token ${env.BUTTONDOWN_API_KEY}`, 'Content-Type': 'application/json', 'X-API-Version': BUTTONDOWN_VERSION },
      body: JSON.stringify(payload),
    });
  } catch {
    console.log('buttondown unreachable');
    return 'busy';
  }
  if (res.status === 200 || res.status === 201) return 'ok';
  const text = await res.text().catch(() => '');
  let code = '';
  try { code = String(JSON.parse(text).code ?? ''); } catch {}
  // only the status and Buttondown's error code are logged, never the address
  console.log(`buttondown ${res.status} ${code}`);
  if (res.status === 400) {
    if (code === 'newsletter_not_accepting_subscribers') return 'busy';
    if (/email_invalid|invalid_email/.test(code)) return 'invalid';
    // already on the list, or turned away by Buttondown's own checks: the visitor gets the same answer either way
    return 'ok';
  }
  return 'busy';
}

function backTo(request, env) {
  const origins = list(env.ALLOWED_ORIGINS);
  const ref = request.headers.get('Referer');
  try {
    if (ref && origins.includes(new URL(ref).origin)) return ref.split('#')[0];
  } catch {}
  return (origins[0] || 'https://oneflamegame.com') + '/';
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/subscribe') return new Response('Not found', { status: 404 });

    const origin = request.headers.get('Origin') || '';
    const allowed = list(env.ALLOWED_ORIGINS).includes(origin);
    const cors = allowed ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };

    if (request.method === 'OPTIONS') {
      if (!allowed) return new Response(null, { status: 403, headers: cors });
      return new Response(null, {
        status: 204,
        headers: { ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' },
      });
    }
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST, OPTIONS' } });

    // the site asks for JSON; a form sent without JavaScript asks for a page, so it goes back where it came from
    const wantsJson = (request.headers.get('Accept') || '').includes('application/json');
    const reply = (ok, reason, status) => {
      if (!wantsJson) return new Response(null, { status: 303, headers: { Location: backTo(request, env) + (ok ? '#signup-sent' : '#signup-error') } });
      return new Response(JSON.stringify(ok ? { ok: true } : { ok: false, reason }), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
      });
    };

    if (!allowed) return reply(false, 'origin', 403);
    if (!env.HASH_KEY) return reply(false, 'busy', 503);

    const text = await readBody(request);
    if (text === null) return reply(false, 'invalid', 413);
    const fields = parseFields(text, request.headers.get('Content-Type'));
    const email = typeof fields.email === 'string' ? fields.email.trim() : '';
    const lang = LANGS.includes(fields.lang) ? fields.lang : 'en';
    const token = String(fields['cf-turnstile-response'] ?? fields.token ?? '');
    const ip = request.headers.get('CF-Connecting-IP') || '';
    const now = Date.now();

    // every attempt counts against the visitor's own limits, before anything else is checked
    const ipHash = await keyedHash(env.HASH_KEY, 'ip:' + ip);
    const perVisitor = await take(env, now, [
      { name: `ip-h:${ipHash}`, limit: limit(env, 'LIMIT_IP_PER_HOUR'), window: HOUR },
      { name: `ip-d:${ipHash}`, limit: limit(env, 'LIMIT_IP_PER_DAY'), window: DAY },
    ]);
    if (!perVisitor.ok) return reply(false, 'busy', 429);

    // a field people never see: anything typed into it means a bot, which gets the same answer as everyone
    if (fields.website) return reply(true, '', 200);

    if (!validEmail(email)) return reply(false, 'invalid', 400);
    if (!token) return reply(false, 'check', 400);
    const human = await verifyTurnstile(env, token, ip);
    if (!human.ok) {
      console.log(`turnstile ${human.why}`);
      return reply(false, 'check', 400);
    }

    const emailHash = await keyedHash(env.HASH_KEY, 'email:' + email.toLowerCase());
    const overall = await take(env, now, [
      { name: `em-h:${emailHash}`, limit: limit(env, 'LIMIT_EMAIL_PER_HOUR'), window: HOUR },
      { name: `em-d:${emailHash}`, limit: limit(env, 'LIMIT_EMAIL_PER_DAY'), window: DAY },
      { name: 'all-h', limit: limit(env, 'LIMIT_ALL_PER_HOUR'), window: HOUR },
      { name: 'all-d', limit: limit(env, 'LIMIT_ALL_PER_DAY'), window: DAY },
    ]);
    if (!overall.ok) {
      // the overall caps are full: try later. Only the address's own limit: no new email goes out,
      // so nobody can use the form to fill someone else's inbox, and the answer looks the same.
      if (overall.over.some((n) => n.startsWith('all-'))) return reply(false, 'busy', 429);
      return reply(true, '', 200);
    }

    const result = await addToButtondown(env, email, ip, lang);
    if (result === 'ok') return reply(true, '', 200);
    if (result === 'invalid') return reply(false, 'invalid', 400);
    return reply(false, 'busy', 503);
  },
};

/**
 * The limits, kept in one Durable Object so every count is exact. Each bucket is a count per time window,
 * stored under "name|window|index"; an alarm deletes windows that have ended.
 */
export class Limits {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const { now, buckets } = await request.json();
    const t = Number(now) || Date.now();
    const keys = buckets.map((b) => `${b.name}|${b.window}|${Math.floor(t / b.window)}`);
    const counts = await this.state.storage.get(keys);
    const over = buckets.filter((b, i) => (counts.get(keys[i]) || 0) >= b.limit).map((b) => b.name);
    if (over.length) return Response.json({ ok: false, over });
    const updates = {};
    buckets.forEach((b, i) => { updates[keys[i]] = (counts.get(keys[i]) || 0) + 1; });
    await this.state.storage.put(updates);
    if ((await this.state.storage.getAlarm()) === null) await this.state.storage.setAlarm(t + 6 * HOUR);
    return Response.json({ ok: true });
  }

  async alarm() {
    const now = Date.now();
    const all = await this.state.storage.list();
    const ended = [];
    for (const key of all.keys()) {
      const [, window, index] = key.split('|');
      if ((Number(index) + 1) * Number(window) <= now) ended.push(key);
    }
    for (let i = 0; i < ended.length; i += 128) await this.state.storage.delete(ended.slice(i, i + 128));
    if (all.size > ended.length) await this.state.storage.setAlarm(now + 6 * HOUR);
  }
}
