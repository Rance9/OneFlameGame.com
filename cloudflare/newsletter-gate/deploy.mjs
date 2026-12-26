// Sets up and deploys the newsletter gate through Cloudflare's API, with no other tools needed.
// It only ever looks up and changes oneflamegame.com and this one Worker.
//
// It needs, in its environment (never in a file):
//   CLOUDFLARE_API_TOKEN  a token that can edit Workers, Turnstile and oneflamegame.com
//   BUTTONDOWN_API_KEY    optional; set to put or replace the Buttondown key in the gate's secrets
//
// usage: node cloudflare/newsletter-gate/deploy.mjs [--dry-run]
// It prints what it does, never a secret. The Turnstile site key it prints is public: it goes in src/data/newsletter.json.
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const ZONE = 'oneflamegame.com';
const SCRIPT = 'one-flame-newsletter-gate';
const HOSTNAME = `subscribe.${ZONE}`;
const WIDGET_NAME = 'OneFlameGame.com newsletter';
const ORIGINS = `https://${ZONE},https://www.${ZONE}`;
const HOSTNAMES = `${ZONE},www.${ZONE}`;
const COMPATIBILITY_DATE = '2026-12-01';
const API = 'https://api.cloudflare.com/client/v4';

const dryRun = process.argv.includes('--dry-run');
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) {
  console.error('CLOUDFLARE_API_TOKEN is not set.');
  process.exit(1);
}

async function cf(method, path, body, { form = false, allow404 = false } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  let payload;
  if (form) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(API + path, { method, headers, body: payload });
  if (allow404 && res.status === 404) return null;
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.success === false) {
    const errors = (j.errors || []).map((e) => `${e.code}: ${e.message}`).join('; ');
    throw new Error(`${method} ${path.replace(/\/challenges\/widgets\/[^/?]+/, '/challenges/widgets/…')} failed (${res.status}) ${errors}`);
  }
  return j.result;
}

const step = (text) => console.log((dryRun ? '[dry run] ' : '') + text);

// 1. the domain and its account, by name only
const zones = await cf('GET', `/zones?name=${ZONE}`);
const zone = zones.find((z) => z.name === ZONE);
if (!zone) throw new Error(`${ZONE} not found`);
const account = zone.account.id;
console.log(`${ZONE}: found`);

// 2. the Turnstile widget: reused if it exists, created if not
const widgets = await cf('GET', `/accounts/${account}/challenges/widgets?per_page=50`);
let widget = widgets.find((w) => w.name === WIDGET_NAME);
if (widget) console.log(`Turnstile widget: exists, site key ${widget.sitekey}`);
else if (dryRun) step(`would create the Turnstile widget "${WIDGET_NAME}" for ${HOSTNAMES}`);
else {
  widget = await cf('POST', `/accounts/${account}/challenges/widgets`, { name: WIDGET_NAME, domains: [ZONE, `www.${ZONE}`], mode: 'managed', region: 'world' });
  console.log(`Turnstile widget: created, site key ${widget.sitekey}`);
}

// 3. the Worker: is it there, and is its limits object set up yet?
const scripts = await cf('GET', `/accounts/${account}/workers/scripts`);
const existing = scripts.find((s) => s.id === SCRIPT);
const metadata = {
  main_module: 'index.js',
  compatibility_date: COMPATIBILITY_DATE,
  bindings: [
    { type: 'durable_object_namespace', name: 'LIMITS', class_name: 'Limits' },
    { type: 'plain_text', name: 'ALLOWED_ORIGINS', text: ORIGINS },
    { type: 'plain_text', name: 'ALLOWED_HOSTNAMES', text: HOSTNAMES },
  ],
  keep_bindings: ['secret_text'],
  // no stored request logs: they would keep visitors' IP addresses, which the Privacy page says the gate never stores.
  // Live logs in the dashboard still work while someone watches.
  observability: { enabled: false },
};
if (!existing || !existing.migration_tag) metadata.migrations = { new_tag: 'v1', new_sqlite_classes: ['Limits'] };
const code = readFileSync(new URL('./src/index.js', import.meta.url));
if (dryRun) step(`would ${existing ? 'update' : 'create'} the Worker ${SCRIPT}${metadata.migrations ? ', with its limits object' : ''}`);
else {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('index.js', new Blob([code], { type: 'application/javascript+module' }), 'index.js');
  await cf('PUT', `/accounts/${account}/workers/scripts/${SCRIPT}`, form, { form: true });
  console.log(`Worker ${SCRIPT}: ${existing ? 'updated' : 'created'}`);
}

// 4. its secrets: the Turnstile secret straight from Cloudflare, the hash key made once, the Buttondown key when given
const have = existing || !dryRun ? (await cf('GET', `/accounts/${account}/workers/scripts/${SCRIPT}/secrets`, undefined, { allow404: true })) || [] : [];
const names = new Set(have.map((s) => s.name));
const putSecret = async (name, text) => {
  if (dryRun) return step(`would set the secret ${name}`);
  await cf('PUT', `/accounts/${account}/workers/scripts/${SCRIPT}/secrets`, { name, text, type: 'secret_text' });
  console.log(`secret ${name}: set`);
};
if (widget && !names.has('TURNSTILE_SECRET')) {
  const full = await cf('GET', `/accounts/${account}/challenges/widgets/${widget.sitekey}`);
  await putSecret('TURNSTILE_SECRET', full.secret);
} else if (names.has('TURNSTILE_SECRET')) console.log('secret TURNSTILE_SECRET: already set');
if (!names.has('HASH_KEY')) await putSecret('HASH_KEY', randomBytes(32).toString('hex'));
else console.log('secret HASH_KEY: already set');
if (process.env.BUTTONDOWN_API_KEY) await putSecret('BUTTONDOWN_API_KEY', process.env.BUTTONDOWN_API_KEY.trim());
else console.log(`secret BUTTONDOWN_API_KEY: ${names.has('BUTTONDOWN_API_KEY') ? 'already set' : 'not set yet (the gate answers "try later" until it is)'}`);

// 5. only its own address: subscribe.oneflamegame.com on, the workers.dev address off
if (dryRun) step(`would attach ${HOSTNAME} and turn off the workers.dev address`);
else {
  await cf('PUT', `/accounts/${account}/workers/domains`, { hostname: HOSTNAME, service: SCRIPT, zone_id: zone.id, environment: 'production' });
  console.log(`address ${HOSTNAME}: attached`);
  await cf('POST', `/accounts/${account}/workers/scripts/${SCRIPT}/subdomain`, { enabled: false });
  console.log('workers.dev address: off');
}
