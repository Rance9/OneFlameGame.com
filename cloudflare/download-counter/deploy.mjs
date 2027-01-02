// Sets up and deploys the download service through Cloudflare's API, with no other tools needed.
// It only ever looks up and changes oneflamegame.com's download address, this one Worker and this one private bucket.
//
// It needs, in its environment (never in a file):
//   CLOUDFLARE_API_TOKEN  a token that can edit Workers and oneflamegame.com, and R2 once there is a release
//
// usage: node cloudflare/download-counter/deploy.mjs [--zip <the ZIP of a release>] [--apply]
// Without --apply it only says what it would do. It prints no secret and no account name.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { RELEASES } from './src/releases.js';

const ZONE = 'oneflamegame.com';
const HOSTNAME = `download.${ZONE}`;
const SCRIPT = 'one-flame-download-counter';
const BUCKET = 'one-flame-downloads';
const DATASET = 'one_flame_downloads';
const MODULES = ['index.js', 'releases.js', 'words.js'];
const COMPATIBILITY_DATE = '2026-11-01';
const API = 'https://api.cloudflare.com/client/v4';

const apply = process.argv.includes('--apply');
const zipAt = process.argv.indexOf('--zip');
const token = process.env.CLOUDFLARE_API_TOKEN;
const stop = (why) => {
  console.error(why);
  process.exit(1);
};
if (!token) stop('CLOUDFLARE_API_TOKEN is not set.');

async function call(method, path, body, { type = 'application/json', allow404 = false } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (body !== undefined && type) headers['Content-Type'] = type;
  const res = await fetch(API + path, { method, headers, body: body !== undefined && type === 'application/json' ? JSON.stringify(body) : body });
  if (allow404 && res.status === 404) return null;
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(`${method} ${path.replace(/[0-9a-f]{32}/g, '…')} failed (${res.status}) ${(j.errors || []).map((e) => `${e.code}: ${e.message}`).join('; ')}`);
  }
  return res;
}
const cf = async (...a) => {
  const res = await call(...a);
  return res && (await res.json()).result;
};
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const step = (text) => console.log(`${apply ? '' : '[preview] would '}${text}`);

// 1. the releases in this folder, and the ZIP when one is given
const open = Object.values(RELEASES).filter((r) => r.open);
let zip;
if (zipAt > 0) {
  zip = readFileSync(process.argv[zipAt + 1]);
  if (!Object.values(RELEASES).some((r) => r.zipSha256 === sha256(zip) && r.zipBytes === zip.length)) stop('This ZIP is not in src/releases.js.');
}
console.log(open.length ? `Open releases: ${open.map((r) => r.zipName).join(', ')}` : 'Open releases: none, so the service stays closed');

// 2. the domain and its account, by name only, and who has the download address now
const zone = (await cf('GET', `/zones?name=${ZONE}`)).find((z) => z.name === ZONE);
if (!zone) stop(`${ZONE} not found`);
const account = `/accounts/${zone.account.id}`;
console.log(`${ZONE}: found, ${zone.plan?.name}`);
const attached = (await cf('GET', `${account}/workers/domains?zone_id=${zone.id}`)).find((d) => d.hostname === HOSTNAME);
if (attached && attached.service !== SCRIPT) stop(`${HOSTNAME} belongs to another Worker.`);
const records = await cf('GET', `/zones/${zone.id}/dns_records?name=${HOSTNAME}`);
if (!attached && records.length) stop(`${HOSTNAME} already has a DNS record that isn't this service's.`);
console.log(`${HOSTNAME}: ${attached ? 'attached to this service' : 'not in use'}`);

// 3. the private bucket, needed from the first release on: made if it isn't there, and never with a public address
const stored = open.length > 0 || Boolean(zip);
if (stored) {
  const bucket = `${account}/r2/buckets/${BUCKET}`;
  const there = (await cf('GET', `${account}/r2/buckets?per_page=1000`)).buckets.some((b) => b.name === BUCKET);
  if (there) console.log(`bucket ${BUCKET}: exists`);
  else {
    step(`make the private bucket ${BUCKET}`);
    if (apply) await cf('POST', `${account}/r2/buckets`, { name: BUCKET });
  }
  if (apply || there) {
    const managed = await cf('GET', `${bucket}/domains/managed`);
    const custom = await cf('GET', `${bucket}/domains/custom`);
    if (managed.enabled !== false || (custom.domains ?? []).length) stop(`bucket ${BUCKET} has a public address. Turn that off first.`);
    console.log(`bucket ${BUCKET}: no public address`);
  }
  if (zip) {
    step(`put the ZIP ${sha256(zip)} in the bucket`);
    if (apply) await call('PUT', `${bucket}/objects/${sha256(zip)}.zip`, zip, { type: 'application/zip' });
  }
  // an open release whose file isn't there, or isn't right, never goes up
  if (apply || !zip)
    for (const r of open) {
      const res = await call('GET', `${bucket}/objects/${r.zipSha256}.zip`, undefined, { allow404: true });
      const bytes = res && Buffer.from(await res.arrayBuffer());
      if (!bytes || bytes.length !== r.zipBytes || sha256(bytes) !== r.zipSha256) stop(`${r.zipName} is not in the bucket as approved. Add it with --zip.`);
      console.log(`${r.zipName}: in the bucket, and exactly the approved file`);
    }
} else console.log('bucket: not needed while the service is closed');

// 4. the Worker, with the anonymous count, the bucket when it's needed, and no stored request logs
const exists = (await cf('GET', `${account}/workers/scripts`)).some((s) => s.id === SCRIPT);
step(`${exists ? 'update' : 'create'} the Worker ${SCRIPT}`);
if (apply) {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({
    main_module: 'index.js',
    compatibility_date: COMPATIBILITY_DATE,
    bindings: [
      ...(stored ? [{ type: 'r2_bucket', name: 'RELEASES_BUCKET', bucket_name: BUCKET }] : []),
      { type: 'analytics_engine', name: 'DOWNLOADS', dataset: DATASET },
    ],
    observability: { enabled: false },
    logpush: false,
  })], { type: 'application/json' }));
  for (const name of MODULES) form.append(name, new Blob([readFileSync(new URL(`./src/${name}`, import.meta.url))], { type: 'application/javascript+module' }), name);
  await cf('PUT', `${account}/workers/scripts/${SCRIPT}`, form, { type: null });
}

// 5. only its own address
step(`attach ${HOSTNAME} and keep the workers.dev address off`);
if (apply) {
  await cf('POST', `${account}/workers/scripts/${SCRIPT}/subdomain`, { enabled: false, previews_enabled: false });
  if (!attached) await cf('PUT', `${account}/workers/domains`, { hostname: HOSTNAME, service: SCRIPT, zone_id: zone.id, environment: 'production' });
  console.log('Done.');
}
