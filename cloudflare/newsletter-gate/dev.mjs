// Runs the gate on this computer at http://localhost:8787/subscribe, for the site's development server.
// The bot check uses Cloudflare's always-pass test secret; Buttondown is only pretended, nothing is sent to it.
// usage: node cloudflare/newsletter-gate/dev.mjs
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import gate from './src/index.js';
import { fakeLimits } from './test/fakes.mjs';

const PORT = 8787;
const env = {
  ALLOWED_ORIGINS: 'http://localhost:4321',
  ALLOWED_HOSTNAMES: '', // Cloudflare's test keys don't report the real hostname
  TURNSTILE_SECRET: '1x0000000000000000000000000000000AA', // Cloudflare's documented always-pass test secret
  BUTTONDOWN_API_KEY: 'pretend',
  HASH_KEY: randomBytes(32).toString('hex'),
  LIMITS: fakeLimits(),
};

const realFetch = globalThis.fetch;
let added = 0;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://api.buttondown.com/')) {
    added++;
    console.log(`Buttondown (pretend): would add an address; ${added} so far`);
    return new Response('{}', { status: 201 });
  }
  return realFetch(url, init);
};

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  headers.set('CF-Connecting-IP', req.socket.remoteAddress || '127.0.0.1');
  const body = ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks);
  const response = await gate.fetch(new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers, body }), env);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
  console.log(`${req.method} ${req.url} -> ${response.status}`);
}).listen(PORT, '127.0.0.1', () => console.log(`gate running at http://localhost:${PORT}/subscribe`));
