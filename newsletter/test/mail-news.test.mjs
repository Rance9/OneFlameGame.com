// Tests for mailing news posts, with a stand-in for Buttondown: nothing is sent. usage: node --test newsletter/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issue } from '../issue.mjs';
import { mailPost, readMailing, writeMailing } from '../mail-news.mjs';
import { LANGS } from '../look.mjs';

const post = (over = {}) => ({ slug: 'a-post', langs: Object.fromEntries(LANGS.map((l) => [l, { title: `Title ${l}`, summary: `Summary ${l}`, date: 'DEC 29, 2026', note: null, ...over }])) });
const quiet = { wait: async () => {}, log: () => {}, now: () => new Date('2026-12-29T18:00:00Z') };

function fake({ emails = [], onSend = (e) => { e.status = 'sent'; e.publish_date = '2026-12-29T18:00:00Z'; }, alter = (e) => e } = {}) {
  const box = { emails, sends: 0 };
  // Buttondown gives an email's canonical_url, when it has one, as its address
  const shown = (e) => ({ ...e, absolute_url: e.canonical_url || e.absolute_url });
  box.call = async (method, path, body) => {
    if (method === 'GET' && path.startsWith('/emails?')) return { results: emails.map((e) => ({ ...e })), next: null };
    const id = path.split('/')[2];
    if (method === 'POST') { const e = alter({ id: `em_${emails.length + 1}`, absolute_url: 'https://newsletter.oneflamegame.com/archive/x/', ...body }); emails.push(e); return { ...e }; }
    const e = emails.find((x) => x.id === id);
    if (method === 'PATCH') { if (body.status === 'about_to_send') { box.sends++; onSend(e); } else Object.assign(e, body); return { ...e }; }
    return shown(e);
  };
  return box;
}

test('mails a post once', async () => {
  const b = fake();
  assert.equal(await mailPost(b.call, post(), quiet), 'Mailed Dec 29, 2026');
  assert.equal(await mailPost(b.call, post(), quiet), 'Mailed Dec 29, 2026');
  assert.equal(b.sends, 1);
  assert.equal(b.emails.length, 1);
  assert.equal(b.emails[0].archival_mode, 'disabled');
  assert.equal(b.emails[0].slug, 'a-post');
});
test('never sends again while the first send is on its way', async () => {
  for (const status of ['about_to_send', 'in_flight', 'throttled', 'paused', 'partially_sent', 'scheduled', 'resending']) {
    const b = fake({ emails: [{ id: 'em_1', status, metadata: { site_post: 'a-post' } }] });
    assert.match(await mailPost(b.call, post(), quiet), /^Mailed/);
    assert.equal(b.sends, 0);
  }
});
test('another post\'s email does not count', async () => {
  const b = fake({ emails: [{ id: 'em_1', status: 'sent', metadata: { site_post: 'other' } }, { id: 'em_2', status: 'sent', metadata: {} }] });
  await mailPost(b.call, post(), quiet);
  assert.equal(b.sends, 1);
});
test('a leftover draft is reused', async () => {
  const b = fake({ emails: [{ id: 'em_1', status: 'draft', absolute_url: 'https://buttondown.com/oneflamegame/archive/x/', subject: 'old', body: 'old', metadata: { site_post: 'a-post' } }] });
  await mailPost(b.call, post(), quiet);
  assert.equal(b.emails.length, 1);
  assert.match(b.emails[0].subject, /Title en/);
});
test('a lost answer after the send started still counts as mailed', async () => {
  const b = fake({ onSend: (e) => { e.status = 'in_flight'; throw new Error('timeout'); } });
  assert.match(await mailPost(b.call, post(), quiet), /^Mailed/);
});
test('a refused send is reported, and can be tried again', async () => {
  let refuse = true;
  const b = fake({ onSend: (e) => { if (refuse) throw new Error('Buttondown answered 403'); e.status = 'sent'; } });
  await assert.rejects(mailPost(b.call, post(), quiet), /403/);
  refuse = false;
  assert.match(await mailPost(b.call, post(), quiet), /^Mailed/);
  assert.equal(b.emails.length, 1);
});
test('an email Buttondown changed or sent too early is not sent', async () => {
  let b = fake({ alter: (e) => ({ ...e, body: 'something else' }) });
  await assert.rejects(mailPost(b.call, post(), quiet), /changed the email/);
  assert.equal(b.sends, 0);
  b = fake({ alter: (e) => ({ ...e, absolute_url: 'https://buttondown.com/another/archive/x/' }) });
  await assert.rejects(mailPost(b.call, post(), quiet), /another newsletter/);
  assert.equal(b.sends, 0);
  b = fake({ onSend: (e) => { e.status = 'errored'; } });
  await assert.rejects(mailPost(b.call, post(), quiet), /errored/);
});
test('the email has every language, its links and no stray template tags', () => {
  const { subject, body } = issue(post({ summary: 'Braces {{ here }} & <b>' }));
  for (const l of LANGS) assert.ok(subject.includes(`Title ${l}`) && body.includes(l === 'en' ? 'oneflamegame.com/news/a-post/' : `oneflamegame.com/${l}/news/a-post/`));
  assert.ok(body.includes('&#123;&#123; here &#125;&#125; &amp; &lt;b&gt;'));
  assert.deepEqual([...new Set(body.match(/\{\{.*?\}\}/g))], ['{{ unsubscribe_url }}']);
  assert.throws(() => issue(post({ title: 'A {{ title }}' })), /subject/);
});
test('only the mailing lines of a post change', () => {
  const md = "---\ntitle: 'Mail: a story'\ndraft: false\nmail: true\nmailed: 'Not sent: a long reason\n  on two lines'\n---\n\n<p>mail: true</p>\n";
  assert.deepEqual(readMailing(md), { mail: true, mailed: 'Not sent: a long reason on two lines' });
  assert.equal(writeMailing(md, 'Mailed Dec 29, 2026'), "---\ntitle: 'Mail: a story'\ndraft: false\nmail: false\nmailed: 'Mailed Dec 29, 2026'\n---\n\n<p>mail: true</p>\n");
  const plain = '---\r\ntitle: A\r\n---\r\n\r\nx';
  assert.deepEqual(readMailing(plain), { mail: false, mailed: '' });
  assert.equal(writeMailing(plain, "It's"), "---\r\ntitle: A\r\nmail: false\r\nmailed: 'It''s'\r\n---\r\n\r\nx");
});
