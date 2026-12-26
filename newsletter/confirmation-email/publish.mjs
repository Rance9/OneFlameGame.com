// Puts the confirmation email built by build.mjs into Buttondown.
//  1. Uploads each image Buttondown doesn't have yet (images/uploaded.json remembers what was sent, by content), and
//     puts the image addresses into the email.
//  2. Sets the newsletter's confirmation email (layout, subject and body) and its email CSS (../email-theme.css,
//     which applies to every email the newsletter sends). The layout is Buttondown's standard "modern" one, with
//     body.html inside it; --frame naked uses the bare layout with email.html instead (Professional plan only).
//  3. Reads the settings back and compares them with what was sent.
// The Buttondown API key comes from the BUTTONDOWN_SETUP_KEY environment variable and is never printed or saved.
// usage: node newsletter/confirmation-email/publish.mjs [--frame modern|naked] [--dry-run]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const API = 'https://api.buttondown.com/v1';
const VERSION = '2026-11-10'; // the API version this was written and tested against
const dryRun = process.argv.includes('--dry-run');
const frameAt = process.argv.indexOf('--frame');
const frame = frameAt > 0 ? process.argv[frameAt + 1] : 'modern';
if (!['modern', 'naked'].includes(frame)) { console.error(`--frame must be modern or naked, not ${frame}`); process.exit(1); }
const key = process.env.BUTTONDOWN_SETUP_KEY;
if (!key) { console.error('BUTTONDOWN_SETUP_KEY is not set.'); process.exit(1); }
const headers = { Authorization: `Token ${key}`, 'X-API-Version': VERSION };

async function call(method, path, body) {
  const init = { method, headers: { ...headers } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json; charset=utf-8'; }
  const res = await fetch(API + path, init);
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json?.code ?? ''} ${json?.detail ?? text.slice(0, 200)}`);
  return json;
}

// ---------- 1. images ----------
const sizes = JSON.parse(readFileSync(join(here, 'images', 'sizes.json'), 'utf8'));
const recordFile = join(here, 'images', 'uploaded.json');
const record = existsSync(recordFile) ? JSON.parse(readFileSync(recordFile, 'utf8')) : {};
const urls = {};
let uploaded = 0;
for (const name of Object.keys(sizes)) {
  const file = readFileSync(join(here, 'images', `${name}.png`));
  const sha256 = createHash('sha256').update(file).digest('hex');
  if (record[name]?.sha256 === sha256) { urls[name] = record[name].url; continue; }
  if (dryRun) { uploaded += 1; urls[name] = `https://assets.buttondown.email/images/(${name}).png`; continue; }
  const form = new FormData();
  form.append('image', new Blob([file], { type: 'image/png' }), `${name}.png`);
  const answer = await call('POST', '/images', form);
  const url = Object.values(answer ?? {}).find((v) => typeof v === 'string' && /^https:\/\/assets\.buttondown\.email\//.test(v));
  if (!url) throw new Error(`upload of ${name}.png gave no image address (fields: ${Object.keys(answer ?? {}).join(', ')})`);
  record[name] = { sha256, url };
  urls[name] = url;
  uploaded += 1;
  writeFileSync(recordFile, JSON.stringify(record, null, 2) + '\n'); // saved after each upload, so a failure later loses nothing
}
console.log(`images: ${uploaded} ${dryRun ? 'to upload' : 'uploaded'}, ${Object.keys(sizes).length - uploaded} already there`);

const source = frame === 'naked' ? 'email.html' : 'body.html';
const html = readFileSync(join(here, source), 'utf8').replace(/__IMG_([a-z-]+)__/g, (m, n) => {
  if (!urls[n]) throw new Error(`${source} uses an image with no upload: ${n}`);
  return urls[n];
});
const subject = readFileSync(join(here, 'subject.txt'), 'utf8').trim();
if (!html.includes('{{ confirmation_url }}')) throw new Error(`${source} has no confirmation link`);
const css = readFileSync(join(here, '..', 'email-theme.css'), 'utf8').trim();

// ---------- 2. the confirmation email ----------
const list = await call('GET', '/newsletters');
const newsletters = list?.results ?? list;
if (!Array.isArray(newsletters) || newsletters.length !== 1) throw new Error(`expected one newsletter, found ${newsletters?.length}`);
const id = newsletters[0].id;
const change = {
  custom_subscription_confirmation_email_template: frame,
  custom_subscription_confirmation_email_subject: subject,
  custom_subscription_confirmation_email_text: html,
  css,
};
for (const [k, v] of Object.entries(change)) console.log(`${k}: ${String(newsletters[0][k] ?? '').length} -> ${v.length} characters${v.length < 40 ? ` ('${v}')` : ''}`);
if (dryRun) { console.log('[dry run] nothing changed'); process.exit(0); }
const after = await call('PATCH', `/newsletters/${id}`, change);

// ---------- 3. read back ----------
let same = true;
for (const [k, v] of Object.entries(change)) {
  const got = String(after?.[k] ?? '');
  if (got === v) continue;
  same = false;
  let i = 0; while (i < got.length && got[i] === v[i]) i++;
  console.log(`${k}: Buttondown kept ${got.length} characters, not ${v.length}; first difference at ${i}: sent '${v.slice(i, i + 60)}', got '${got.slice(i, i + 60)}'`);
}
console.log(same ? `read back: all ${Object.keys(change).length} settings exactly as sent` : 'read back: see the differences above');
