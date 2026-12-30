// Mails news posts to the newsletter list, once each, and writes the result into the post, where the news manager
// shows it. GitHub runs this after every deploy (.github/workflows/deploy.yml); there is nothing to do unless a
// published post has "Mail to the list" switched on.
//  1. Waits until the live site is the deployed commit, and reads from it the posts waiting to be mailed
//     (/news/mailing.json) and checks each post's page is there.
//  2. Looks at the newest version of the post on main: switched off again, or already marked mailed, means don't send.
//  3. Asks Buttondown for an email made for this post (each carries the post's name in its metadata). One that was
//     sent, or is on its way, is never sent again, whatever the post says. A leftover draft is reused.
//  4. Saves the email as a draft, checks Buttondown kept it as written, then sends it to the list.
//  5. Writes "Mailed <date>" or "Not sent: <why>" into the English post, switches "Mail to the list" off, and commits
//     that to main. A commit made with the workflow's own token starts no new deploy.
//  6. Puts back any "Mailed" mark that is missing from a post Buttondown did mail: saving a post from a news manager
//     window opened before the mailing writes the old copy over it.
// A post that couldn't be mailed makes the run fail, so GitHub says so by email. Switching "Mail to the list" on again
// tries again.
// Needs BUTTONDOWN_MAIL_KEY (a Buttondown key for this newsletter that can write and send emails), never printed.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { issue } from './issue.mjs';

const SITE = 'https://oneflamegame.com';
const API = 'https://api.buttondown.com/v1';
const VERSION = '2026-11-10'; // the API version this was written and tested against
// how the address Buttondown gives an email starts when the key belongs to this newsletter: the account can hold others
const OURS = /^https:\/\/(newsletter\.oneflamegame\.com|buttondown\.com\/oneflamegame)\//;
const ZONE = 'America/Chicago'; // the newsletter's time zone
const SENT = ['about_to_send', 'scheduled', 'in_flight', 'sent', 'partially_sent', 'throttled', 'resending', 'paused'];
const SLUG = /^[a-z0-9][a-z0-9_-]*$/i;

export const postFile = (slug) => `src/content/news/en/${slug}.md`;
export const mailedText = (when) => `Mailed ${new Intl.DateTimeFormat('en-US', { timeZone: ZONE, month: 'short', day: 'numeric', year: 'numeric' }).format(when)}`;
export const isMailed = (status) => /^Mailed\b/.test(status);

const sentOn = (email, now) => mailedText(email.publish_date ? new Date(email.publish_date) : now);

// ---------- the post's front matter ----------
// Only the two lines about mailing are read or changed; the rest of the file stays exactly as the editor wrote it.
const FRONT = /^(---\r?\n)([\s\S]*?\r?\n)(---(?:\r?\n|$))/;
const line = (name) => new RegExp(`^${name}:.*(?:\\r?\\n[ \\t]+.*)*\\r?\\n`, 'm');
export function readMailing(md) {
  const front = FRONT.exec(md);
  if (!front) throw new Error('the post has no front matter');
  const value = (name) => (line(name).exec(front[2])?.[0] ?? '').replace(/^[^:]*:/, '').replace(/\s+/g, ' ').trim().replace(/^(['"])(.*)\1$/, '$2');
  return { mail: value('mail') === 'true', mailed: value('mailed') };
}
export function writeMailing(md, status) {
  const front = FRONT.exec(md);
  if (!front) throw new Error('the post has no front matter');
  const nl = front[1].slice(3);
  let yaml = front[2];
  for (const [name, value] of [['mail', 'false'], ['mailed', `'${status.replace(/'/g, "''")}'`]]) {
    const put = `${name}: ${value}${nl}`;
    yaml = line(name).test(yaml) ? yaml.replace(line(name), () => put) : yaml + put;
  }
  return front[1] + yaml + front[3] + md.slice(front[0].length);
}

// ---------- Buttondown ----------
export function buttondown(key, fetcher = fetch) {
  return async (method, path, body) => {
    const headers = { Authorization: `Token ${key}`, 'X-API-Version': VERSION };
    // Buttondown asks for this header the first time a key sends an email
    if (body?.status === 'about_to_send') headers['X-Buttondown-Live-Dangerously'] = 'true';
    const init = { method, headers, signal: AbortSignal.timeout(30000) };
    if (body !== undefined) { init.body = JSON.stringify(body); headers['Content-Type'] = 'application/json; charset=utf-8'; }
    const res = await fetcher(API + path, init);
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    if (!res.ok) throw Object.assign(new Error(`Buttondown answered ${res.status}${json?.code ? ` (${json.code})` : ''}`), { status: res.status, detail: json?.detail ?? text.slice(0, 200) });
    return json;
  };
}

/** Every email Buttondown has that was made for a post. */
export async function postEmails(call) {
  const found = [];
  for (let page = 1; page <= 200; page++) {
    const list = await call('GET', `/emails?ordering=-creation_date&excluded_fields=body&page=${page}`);
    if (!Array.isArray(list?.results)) throw new Error('Buttondown\'s list of emails could not be read');
    found.push(...list.results.filter((e) => e.metadata?.site_post));
    if (!list.next) return found;
  }
  throw new Error('Buttondown\'s list of emails has no end');
}

/** Mails one post, unless Buttondown already has. Returns the status to show in the news manager. */
export async function mailPost(call, post, { wait = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, now = () => new Date() } = {}) {
  const before = (await postEmails(call)).filter((e) => e.metadata.site_post === post.slug);
  const sent = before.find((e) => SENT.includes(e.status));
  if (sent) { log(`${post.slug}: Buttondown already has it as ${sent.status}; not sent again`); return sentOn(sent, now()); }

  const { subject, body } = issue(post);
  const content = {
    // the slug also labels the email's links for visit counts; without one, Buttondown makes it from the subject's tags
    subject, body, slug: post.slug.slice(0, 100), status: 'draft', archival_mode: 'disabled', commenting_mode: 'disabled',
    // no canonical_url: Buttondown would give that as the email's address, which the check below reads
    canonical_url: '', description: post.langs.en.summary, metadata: { site_post: post.slug },
  };
  const old = before.find((e) => e.status === 'draft');
  const draft = old ? await call('PATCH', `/emails/${old.id}`, content) : await call('POST', '/emails', content);
  if (draft.status !== 'draft') throw new Error(`Buttondown saved the email as ${draft.status}, not as a draft`);
  const kept = await call('GET', `/emails/${draft.id}`);
  if (kept.subject !== subject || kept.body.trim() !== body.trim() || kept.metadata?.site_post !== post.slug) throw new Error('Buttondown changed the email when saving it');
  if (!OURS.test(kept.absolute_url ?? '')) throw new Error('the Buttondown key belongs to another newsletter');
  log(`${post.slug}: draft ${draft.id} saved`);

  let failed = null;
  try { await call('PATCH', `/emails/${draft.id}`, { status: 'about_to_send' }); } catch (e) { failed = e; }
  // the answer can get lost after Buttondown has started sending, so what counts is what Buttondown says now
  let email = null;
  for (let i = 0; i < 36; i++) {
    try { email = await call('GET', `/emails/${draft.id}`); } catch (e) { log(`${post.slug}: could not look (${e.message})`); }
    if (email?.status === 'sent' || email?.status === 'errored' || (failed && email?.status === 'draft')) break;
    await wait(5000);
  }
  log(`${post.slug}: Buttondown says ${email?.status ?? 'nothing'}`);
  if (email && SENT.includes(email.status)) return sentOn(email, now());
  if (failed && email?.status === 'draft') throw failed;
  throw new Error(email ? `Buttondown stopped at "${email.status}"` : 'Buttondown stopped answering; it may have been sent');
}

// ---------- the run ----------
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const onMain = (slug) => { git('fetch', '--quiet', 'origin', 'main'); return execFileSync('git', ['show', `origin/main:${postFile(slug)}`], { cwd: root, encoding: 'utf8' }); };

async function waitForSite(commit) {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${SITE}/news/mailing.json?check=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
      if (res.ok) { const live = await res.json(); if (live.commit === commit) return live.posts; }
    } catch {}
    await pause(10000);
  }
  return null;
}

/** Commits the status to the newest main; someone may be saving posts at the same time, so it tries again. */
async function record(slug, status) {
  for (let i = 0; i < 6; i++) {
    git('fetch', '--quiet', 'origin', 'main');
    git('checkout', '--quiet', '--detach', '--force', 'origin/main');
    const file = join(root, postFile(slug));
    if (!existsSync(file)) { console.log(`${slug}: the post is gone from main; nothing to write`); return; }
    const md = readFileSync(file, 'utf8');
    const next = writeMailing(md, status);
    if (next === md) return;
    writeFileSync(file, next);
    git('-c', 'user.name=Rance9', '-c', 'user.email=215580631+Rance9@users.noreply.github.com', 'commit', '--quiet', '-m', `Update News post “${slug}” (${isMailed(status) ? 'mailed to the list' : 'not mailed'})`, '--', postFile(slug));
    try { git('push', '--quiet', 'origin', 'HEAD:main'); console.log(`${slug}: "${status}" saved in the post`); return; } catch { await pause(3000 * (i + 1)); }
  }
  throw new Error(`${slug}: "${status}" could not be saved in the post`);
}

async function restoreMarks(call) {
  const sent = (await postEmails(call)).filter((e) => SENT.includes(e.status) && SLUG.test(e.metadata.site_post));
  for (const email of sent) {
    let md;
    try { md = onMain(email.metadata.site_post); } catch { continue; } // the post was deleted or renamed
    if (!isMailed(readMailing(md).mailed)) await record(email.metadata.site_post, sentOn(email, new Date()));
  }
}

async function main() {
  const commit = process.env.GITHUB_SHA;
  if (!commit) throw new Error('GITHUB_SHA is not set: this runs in the deploy workflow');
  const posts = await waitForSite(commit);
  if (!posts) throw new Error('the live site did not become this deploy within 5 minutes; nothing was mailed');
  if (!posts.length) console.log('No post is waiting to be mailed.');
  let trouble = false;
  let call = null;
  for (const post of posts) {
    if (!SLUG.test(post.slug)) throw new Error('a waiting post has an address this can\'t use');
    let status;
    const now = readMailing(onMain(post.slug));
    if (isMailed(now.mailed)) { if (!now.mail) continue; status = now.mailed; console.log(`${post.slug}: already mailed; not sent again`); }
    else if (!now.mail) { console.log(`${post.slug}: "Mail to the list" was switched off again; not sent`); continue; }
    else {
      try {
        if (!call) {
          if (!process.env.BUTTONDOWN_MAIL_KEY) throw new Error('the Buttondown key is missing in GitHub');
          call = buttondown(process.env.BUTTONDOWN_MAIL_KEY);
        }
        const page = await fetch(`${SITE}/news/${post.slug}/?check=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
        if (!page.ok) throw new Error('the post\'s page is not live');
        status = await mailPost(call, post);
      } catch (e) {
        trouble = true;
        console.error(`${post.slug}: ${e.message}${e.detail ? ` - ${JSON.stringify(e.detail).slice(0, 300)}` : ''}`);
        status = `Not sent: ${e.message}`.replace(/\s+/g, ' ').slice(0, 110);
      }
    }
    await record(post.slug, status);
  }
  if (process.env.BUTTONDOWN_MAIL_KEY) {
    try { await restoreMarks(call ?? buttondown(process.env.BUTTONDOWN_MAIL_KEY)); } catch (e) { console.error(`the marks on earlier posts were not checked: ${e.message}`); }
  }
  if (trouble) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
