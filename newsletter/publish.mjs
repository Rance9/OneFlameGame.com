// Puts the sign-up emails built by build.mjs into Buttondown, styles Buttondown's own pages (its extra Confirm page and
// the subscription page the unsubscribe link opens), and sets where people go after they confirm.
//  1. Checks that each picture the emails use (each email's sizes.json lists them) is live on the site, byte for byte
//     the same as in public/email/, and puts the site's addresses for them into the emails. The pictures come from the
//     site rather than Buttondown's image host, so the email's addresses are the site's own apart from the links
//     Buttondown itself puts in. So push the site, and wait for it to go live, before running this.
//  2. Sets, in one go: the confirmation email and the welcome email (layout, subject and body); the reminder, which
//     Buttondown sends once to anyone who hasn't clicked Confirm 24 hours after signing up, and which is the
//     confirmation email again, word for word; the newsletter's email CSS (email-theme.css, which applies to every
//     email the newsletter sends); the newsletter's web CSS (web-theme.css, which styles Buttondown's own pages on
//     newsletter.oneflamegame.com: the extra Confirm page and the subscription page; any picture it uses from the
//     site must be live there); the newsletter's footer (the company's postal address, which anti-spam law asks every
//     newsletter to carry; it stays out of this public repo, in temp/newsletter/footer.html, which git ignores, and
//     when that file isn't there the footer in Buttondown is left as it is); the address replies go to, the
//     newsletter's own news@oneflamegame.com
//     (otherwise Buttondown's shared replies.buttondown.email); and the page Buttondown sends people to after they
//     click Confirm: the site's news page with ?subscribed=1, where a note tells them they're subscribed
//     (src/views/NewsList.astro). The layout is Buttondown's standard "modern" one, with each email's body.html inside
//     it; --frame naked uses the bare layout with email.html instead (Professional plan only). The reminder has no
//     layout setting of its own: it always uses the newsletter's default layout, so it always gets body.html, and the
//     default layout must be "modern".
//  3. Reads the settings back and compares them with what was sent.
// Buttondown's other automatic emails (churn, gift, ungift, premium welcome, expired trial) go only to paying
// subscribers, and the newsletter has no paid subscriptions. Left empty, any of these settings means Buttondown's own
// stock email.
// The Buttondown API key comes from the BUTTONDOWN_SETUP_KEY environment variable and is never printed or saved.
// usage: node newsletter/publish.mjs [--frame modern|naked] [--dry-run]
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const API = 'https://api.buttondown.com/v1';
const VERSION = '2026-11-10'; // the API version this was written and tested against
// The newsletter's username in Buttondown. The account can hold other newsletters, and a key other than the account's
// primary key sees only its own newsletter: the key must see this one and no other, or nothing is changed.
const NEWSLETTER = 'oneflamegame';
const SITE = 'https://oneflamegame.com';
const AFTER_CONFIRM = `${SITE}/news/?subscribed=1`;
const REPLY_TO = 'news@oneflamegame.com';
const dryRun = process.argv.includes('--dry-run');
const frameAt = process.argv.indexOf('--frame');
const frame = frameAt > 0 ? process.argv[frameAt + 1] : 'modern';
if (!['modern', 'naked'].includes(frame)) { console.error(`--frame must be modern or naked, not ${frame}`); process.exit(1); }
const key = process.env.BUTTONDOWN_SETUP_KEY;
if (!key) { console.error('BUTTONDOWN_SETUP_KEY is not set.'); process.exit(1); }
const headers = { Authorization: `Token ${key}`, 'X-API-Version': VERSION };

// each email's folder, the newsletter settings that hold it, and the template variables it can't do without
const EMAILS = [
  { folder: 'confirmation-email', setting: 'custom_subscription_confirmation_email', variables: ['{{ confirmation_url }}'] },
  { folder: 'welcome-email', setting: 'custom_subscription_confirmed_email', variables: ['{{ unsubscribe_url }}'] },
];
// the reminder: the confirmation email's subject and body, in settings with no layout of their own
const REMINDER = { from: 'confirmation-email', setting: 'custom_subscription_confirmation_reminder_email' };

async function call(method, path, body) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json; charset=utf-8'; }
  const res = await fetch(API + path, init);
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json?.code ?? ''} ${json?.detail ?? text.slice(0, 200)}`);
  return json;
}

// ---------- 1. pictures ----------
const change = {};
for (const e of EMAILS) {
  const sizes = JSON.parse(readFileSync(join(here, e.folder, 'sizes.json'), 'utf8'));
  const urls = {};
  let notLive = 0;
  for (const name of Object.keys(sizes)) {
    const path = `/email/${e.folder}/${name}.png`;
    const file = readFileSync(join(root, 'public', 'email', e.folder, `${name}.png`));
    // the query string makes the site's cache fetch a fresh copy
    const res = await fetch(`${SITE}${path}?check=${Date.now()}`);
    const live = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
    if (!live?.equals(file)) {
      const why = `${SITE}${path} ${live ? 'is not the same as' : `is not live (${res.status}), unlike`} public${path}`;
      if (!dryRun) throw new Error(`${why}: push the site and wait for it to go live first`);
      console.log(`[dry run] ${why}`);
      notLive += 1;
    }
    urls[name] = SITE + path;
  }
  console.log(`${e.folder} pictures: ${Object.keys(urls).length - notLive} of ${Object.keys(urls).length} live on the site, the same as in public/email/${e.folder}/`);

  const fill = (source) => {
    const html = readFileSync(join(here, e.folder, source), 'utf8').replace(/__IMG_([a-z-]+)__/g, (m, n) => {
      if (!urls[n]) throw new Error(`${e.folder}/${source} uses a picture that isn't in its sizes.json: ${n}`);
      return urls[n];
    });
    for (const v of e.variables) if (!html.includes(v)) throw new Error(`${e.folder}/${source} has no ${v}`);
    return html;
  };
  const subject = readFileSync(join(here, e.folder, 'subject.txt'), 'utf8').trim();
  change[`${e.setting}_template`] = frame;
  change[`${e.setting}_subject`] = subject;
  change[`${e.setting}_text`] = fill(frame === 'naked' ? 'email.html' : 'body.html');
  if (e.folder === REMINDER.from) {
    change[`${REMINDER.setting}_subject`] = subject;
    change[`${REMINDER.setting}_text`] = fill('body.html');
  }
}
if (!(`${REMINDER.setting}_text` in change)) throw new Error(`no ${REMINDER.from} folder for the reminder`);
change.css = readFileSync(join(here, 'email-theme.css'), 'utf8').trim();
change.web_css = readFileSync(join(here, 'web-theme.css'), 'utf8').trim();
for (const [, url] of change.web_css.matchAll(/url\("?(https:\/\/oneflamegame\.com\/[^")]+)"?\)/g)) {
  const res = await fetch(`${url}?check=${Date.now()}`);
  const why = `web-theme.css uses ${url}, which is ${res.ok ? 'live' : `not live (${res.status})`}`;
  if (!res.ok && !dryRun) throw new Error(`${why}: push the site and wait for it to go live first`);
  console.log(res.ok ? why : `[dry run] ${why}`);
}
const footerFile = join(root, 'temp', 'newsletter', 'footer.html');
if (existsSync(footerFile)) change.footer = readFileSync(footerFile, 'utf8').trim();
else console.log('footer: left as it is in Buttondown (temp/newsletter/footer.html is not on this computer)');
change.reply_to_address = REPLY_TO;
change.subscription_confirmation_redirect_url = AFTER_CONFIRM;

// ---------- 2. the settings ----------
const list = await call('GET', '/newsletters');
const newsletters = list?.results ?? list;
const seen = Array.isArray(newsletters) ? newsletters.map((n) => n.username) : [];
if (seen.length !== 1 || seen[0] !== NEWSLETTER) throw new Error(`the key must see the ${NEWSLETTER} newsletter and no other; it sees ${seen.length ? seen.join(', ') : 'none'}`);
const id = newsletters[0].id;
if (newsletters[0].template !== 'modern') throw new Error(`the newsletter's default layout is '${newsletters[0].template}', but the reminder email uses that layout and its body is made for 'modern'`);
for (const [k, v] of Object.entries(change)) console.log(`${k}: ${String(newsletters[0][k] ?? '').length} -> ${v.length} characters${v.length < 60 ? ` ('${v}')` : ''}`);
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
