// Tests for the newsletter gate. Run with:  node --test cloudflare/newsletter-gate/test/
// Cloudflare Turnstile and Buttondown are replaced with stand-ins; nothing leaves this computer.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import gate, { validEmail } from '../src/index.js';
import { fakeLimits } from './fakes.mjs';

const SITE = 'https://oneflamegame.com';
let env;
let calls;
let turnstileAnswer;
let buttondownAnswer;

beforeEach(() => {
  env = {
    ALLOWED_ORIGINS: `${SITE},https://www.oneflamegame.com`,
    ALLOWED_HOSTNAMES: 'oneflamegame.com,www.oneflamegame.com',
    TURNSTILE_SECRET: 'test-secret',
    BUTTONDOWN_API_KEY: 'test-key',
    HASH_KEY: 'test-hash-key',
    LIMITS: fakeLimits(),
  };
  calls = { turnstile: [], buttondown: [] };
  turnstileAnswer = () => ({ success: true, hostname: 'oneflamegame.com', action: 'subscribe' });
  buttondownAnswer = () => new Response(JSON.stringify({ id: 'x' }), { status: 201 });
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('https://challenges.cloudflare.com/')) {
      calls.turnstile.push(Object.fromEntries(init.body.entries()));
      return Response.json(turnstileAnswer());
    }
    if (u.startsWith('https://api.buttondown.com/')) {
      calls.buttondown.push({ headers: init.headers, body: JSON.parse(init.body) });
      return buttondownAnswer();
    }
    throw new Error('unexpected request to ' + u);
  };
});

const post = (fields, { origin = SITE, ip = '203.0.113.7', accept = 'application/json', headers = {} } = {}) =>
  gate.fetch(new Request('https://subscribe.oneflamegame.com/subscribe', {
    method: 'POST',
    headers: { Origin: origin, Accept: accept, 'CF-Connecting-IP': ip, 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields),
  }), env);
const good = (email = 'player@example.com') => ({ email, lang: 'en', 'cf-turnstile-response': 'token-from-the-page' });
const body = async (res) => res.json();

test('accepts ordinary addresses and refuses broken ones', () => {
  for (const ok of ['player@example.com', 'first.last+news@mail.example.co.uk', "o'neil@example.org"]) assert.equal(validEmail(ok), true, ok);
  for (const bad of ['', 'player', 'player@', '@example.com', 'a@b', 'two@@example.com', 'a@b@example.com', 'space @example.com', 'dot.@example.com', '.dot@example.com', 'a..b@example.com', 'player@example', 'player@-bad.com', `${'x'.repeat(65)}@example.com`]) assert.equal(validEmail(bad), false, bad);
});

test('a good sign-up goes to Buttondown with the visitor IP and page language, and nothing else', async () => {
  const res = await post(good());
  assert.equal(res.status, 200);
  assert.deepEqual(await body(res), { ok: true });
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), SITE);
  assert.equal(calls.turnstile.length, 1);
  assert.equal(calls.turnstile[0].response, 'token-from-the-page');
  assert.equal(calls.turnstile[0].remoteip, '203.0.113.7');
  assert.equal(calls.buttondown.length, 1);
  assert.deepEqual(calls.buttondown[0].body, { email_address: 'player@example.com', ip_address: '203.0.113.7', metadata: { lang: 'en' } });
  assert.equal(calls.buttondown[0].headers.Authorization, 'Token test-key');
  assert.equal(calls.buttondown[0].headers['X-API-Version'], '2026-11-10');
});

test('the page language is passed on only when it is one of the site languages', async () => {
  let n = 0;
  const sent = async (lang) => {
    calls.buttondown = [];
    n += 1; // a different visitor and address each time, to stay inside the per-visitor limits
    const fields = good(`player${n}@example.com`);
    if (lang === undefined) delete fields.lang; else fields.lang = lang;
    assert.equal((await post(fields, { ip: `203.0.113.${n}` })).status, 200);
    return calls.buttondown[0].body.metadata;
  };
  assert.deepEqual(await sent('ru'), { lang: 'ru' });
  assert.deepEqual(await sent('pt-br'), { lang: 'pt-br' });
  assert.deepEqual(await sent('ja'), { lang: 'ja' });
  for (const odd of ['xx', 'RU', 'en-US', '<b>', '', undefined]) assert.deepEqual(await sent(odd), { lang: 'en' }, String(odd));
});

test('requests from other sites are refused', async () => {
  const res = await post(good(), { origin: 'https://evil.example' });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(calls.turnstile.length + calls.buttondown.length, 0);
});

test('the browser pre-check is answered for the site only', async () => {
  const ok = await gate.fetch(new Request('https://subscribe.oneflamegame.com/subscribe', { method: 'OPTIONS', headers: { Origin: SITE } }), env);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('Access-Control-Allow-Methods'), 'POST');
  const no = await gate.fetch(new Request('https://subscribe.oneflamegame.com/subscribe', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }), env);
  assert.equal(no.status, 403);
});

test('other paths and methods are turned away', async () => {
  assert.equal((await gate.fetch(new Request('https://subscribe.oneflamegame.com/'), env)).status, 404);
  assert.equal((await gate.fetch(new Request('https://subscribe.oneflamegame.com/subscribe'), env)).status, 405);
});

test('a broken address is refused before the bot check or Buttondown', async () => {
  const res = await post({ ...good(), email: 'not-an-address' });
  assert.equal(res.status, 400);
  assert.deepEqual(await body(res), { ok: false, reason: 'invalid' });
  assert.equal(calls.turnstile.length + calls.buttondown.length, 0);
});

test('no bot-check answer, or a failed one, is refused', async () => {
  const none = await post({ ...good(), 'cf-turnstile-response': '' });
  assert.deepEqual(await body(none), { ok: false, reason: 'check' });
  turnstileAnswer = () => ({ success: false, 'error-codes': ['invalid-input-response'] });
  const failed = await post(good());
  assert.deepEqual(await body(failed), { ok: false, reason: 'check' });
  assert.equal(calls.buttondown.length, 0);
});

test('a bot-check answer made on another site, or for another action, is refused', async () => {
  turnstileAnswer = () => ({ success: true, hostname: 'evil.example', action: 'subscribe' });
  assert.deepEqual(await body(await post(good())), { ok: false, reason: 'check' });
  turnstileAnswer = () => ({ success: true, hostname: 'oneflamegame.com', action: 'login' });
  assert.deepEqual(await body(await post(good())), { ok: false, reason: 'check' });
  assert.equal(calls.buttondown.length, 0);
});

test('the hidden field catches bots, which get the same answer as everyone', async () => {
  const res = await post({ ...good(), website: 'http://spam.example' });
  assert.deepEqual(await body(res), { ok: true });
  assert.equal(calls.turnstile.length + calls.buttondown.length, 0);
});

test('a visitor is cut off after 5 tries in an hour', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await post(good(`p${i}@example.com`))).status, 200);
  const sixth = await post(good('p6@example.com'));
  assert.equal(sixth.status, 429);
  assert.deepEqual(await body(sixth), { ok: false, reason: 'busy' });
  assert.equal(calls.buttondown.length, 5);
  // someone else is not affected
  assert.equal((await post(good('other@example.com'), { ip: '198.51.100.9' })).status, 200);
});

test('the same address gets one confirmation email an hour, and the answer looks the same', async () => {
  assert.deepEqual(await body(await post(good('same@example.com'))), { ok: true });
  assert.deepEqual(await body(await post(good('SAME@example.com'), { ip: '198.51.100.9' })), { ok: true });
  assert.equal(calls.buttondown.length, 1);
});

test('the overall caps hold, whoever signs up', async () => {
  env.LIMIT_ALL_PER_HOUR = '2';
  assert.equal((await post(good('a@example.com'), { ip: '198.51.100.1' })).status, 200);
  assert.equal((await post(good('b@example.com'), { ip: '198.51.100.2' })).status, 200);
  const third = await post(good('c@example.com'), { ip: '198.51.100.3' });
  assert.equal(third.status, 429);
  assert.deepEqual(await body(third), { ok: false, reason: 'busy' });
  assert.equal(calls.buttondown.length, 2);
});

test('Buttondown answers: already on the list looks like success; full or down means try later', async () => {
  // Buttondown's real answer for an address already on the list (seen Dec 26, 2026, API version 2026-11-10)
  buttondownAnswer = () => new Response(JSON.stringify({ code: 'email_already_exists', detail: 'That email address is already subscribed.', metadata: {} }), { status: 400 });
  assert.deepEqual(await body(await post(good('a@example.com'), { ip: '198.51.100.1' })), { ok: true });
  buttondownAnswer = () => new Response(JSON.stringify({ code: 'newsletter_not_accepting_subscribers' }), { status: 400 });
  assert.deepEqual(await body(await post(good('b@example.com'), { ip: '198.51.100.2' })), { ok: false, reason: 'busy' });
  buttondownAnswer = () => new Response('slow down', { status: 429 });
  assert.deepEqual(await body(await post(good('c@example.com'), { ip: '198.51.100.3' })), { ok: false, reason: 'busy' });
  buttondownAnswer = () => new Response('oops', { status: 500 });
  assert.deepEqual(await body(await post(good('d@example.com'), { ip: '198.51.100.4' })), { ok: false, reason: 'busy' });
});

test('no email or IP address is stored, only hashes', async () => {
  await post(good('stored@example.com'));
  const keys = [...env.LIMITS.storage.map.keys()];
  assert.ok(keys.length > 0);
  for (const k of keys) {
    assert.ok(!k.includes('@') && !k.includes('stored') && !k.includes('203.0.113.7'), k);
  }
  assert.ok(env.LIMITS.storage.alarm !== null, 'clean-up is scheduled');
});

test('the clean-up deletes windows that have ended and keeps the current ones', async () => {
  const s = env.LIMITS.storage;
  const now = Date.now();
  const hour = 3_600_000;
  s.map.set(`old|${hour}|${Math.floor(now / hour) - 30}`, 3);
  s.map.set(`current|${hour}|${Math.floor(now / hour)}`, 1);
  await env.LIMITS.object.alarm();
  assert.deepEqual([...s.map.keys()], [`current|${hour}|${Math.floor(now / hour)}`]);
  assert.ok(s.alarm !== null, 'next clean-up is scheduled');
});

test('oversized requests are refused unread', async () => {
  const res = await post({ ...good(), email: 'x'.repeat(5000) + '@example.com' });
  assert.equal(res.status, 413);
  assert.equal(calls.turnstile.length + calls.buttondown.length, 0);
});

test('a form sent without JavaScript goes back to its page', async () => {
  const res = await post({ email: 'player@example.com' }, { accept: 'text/html', headers: { Referer: `${SITE}/news/where-the-ice-sings/` } });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('Location'), `${SITE}/news/where-the-ice-sings/#signup-error`);
});

test('without its hash key the gate does nothing', async () => {
  delete env.HASH_KEY;
  assert.deepEqual(await body(await post(good())), { ok: false, reason: 'busy' });
  assert.equal(calls.turnstile.length + calls.buttondown.length, 0);
});
