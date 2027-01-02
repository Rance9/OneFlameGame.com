// The download service and its packager, tried with made-up data. Nothing here goes online, and there is no game in it.
// usage: node --test cloudflare/download-counter/test/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import closed, { service } from '../src/index.js';
import { RELEASES } from '../src/releases.js';
import { LANGS, WORDS } from '../src/words.js';
import { makeRelease, pack, sha256, unpack } from '../make-release.mjs';

const game = Buffer.concat([Buffer.from('NES\x1a', 'latin1'), Buffer.from('made-up bytes, not a game. '.repeat(900))]);
const termsTxt = Buffer.from('made-up terms\n');
const noticeTxt = Buffer.from('made-up notice\n');
const versions = { 1: { termsSha256: '0'.repeat(64), noticeSha256: '0'.repeat(64) }, 2: { termsSha256: sha256(termsTxt), noticeSha256: sha256(noticeTxt) } };
const input = { game, version: '9.9.9', gameSha256: sha256(game), terms: '2', termsTxt, noticeTxt, versions };
const made = makeRelease(input);
const releases = { ...made.service, '9.9.8': { ...made.service['9.9.9'], open: false } };
const key = `${made.service['9.9.9'].zipSha256}.zip`;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
const GOOD = 'release=9.9.9&terms=2&agree=yes';
const HEAD = { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://oneflamegame.com', Referer: 'https://oneflamegame.com/download/', 'Sec-Fetch-Site': 'same-site', 'User-Agent': UA };

/** Sends one request, and keeps everything the service reads, counts or prints. */
async function send({ path = '/get', method = 'POST', body = GOOD, headers = {}, stored = { [key]: made.zip }, worker = service(releases), env: more = {} } = {}) {
  const read = [];
  const points = [];
  const printed = [];
  const env = {
    RELEASES_BUCKET: {
      async get(name) {
        read.push(name);
        const bytes = stored[name];
        if (bytes instanceof Error) throw bytes;
        return bytes ? { size: bytes.length, arrayBuffer: async () => new Uint8Array(bytes).buffer } : null;
      },
    },
    DOWNLOADS: { writeDataPoint: (point) => points.push(point) },
    ...more,
  };
  const all = { ...HEAD, ...headers };
  for (const name of Object.keys(all)) if (all[name] === null) delete all[name];
  const request = new Request(`https://download.oneflamegame.com${path}`, { method, headers: all, body: method === 'POST' ? body : undefined });
  const real = {};
  for (const name of ['log', 'error', 'warn', 'info']) [real[name], console[name]] = [console[name], (...a) => printed.push(a)];
  let response;
  try {
    response = await worker.fetch(request, env, {});
  } finally {
    Object.assign(console, real);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  return { response, bytes, text: bytes.toString('utf8'), read, points, printed };
}

/** Every refusal: no file, no count, nothing kept or printed, nothing about the inside. */
function refused(r, status) {
  assert.equal(r.response.status, status);
  assert.match(r.response.headers.get('Content-Type'), /^text\/html/);
  assert.equal(r.response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(r.response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(r.response.headers.get('Content-Disposition'), null);
  assert.equal(r.response.headers.get('Location'), null);
  assert.deepEqual(r.points, []);
  assert.deepEqual(r.printed, []);
  assert.ok(!r.bytes.includes('made-up') && !r.bytes.includes('PK\x03'));
  assert.doesNotMatch(r.text, /[0-9a-f]{64}|\.zip|\.nes|bucket|Error|at .*:\d+|github/i);
}

test('as it goes online it has no release, and even a perfect form stays closed', async () => {
  assert.deepEqual(RELEASES, {});
  const r = await send({ worker: closed });
  refused(r, 404);
  assert.deepEqual(r.read, []);
});

test('the form gets the exact ZIP, and one download is counted', async () => {
  const r = await send();
  assert.equal(r.response.status, 200);
  assert.ok(r.bytes.equals(made.zip));
  assert.equal(r.response.headers.get('Content-Type'), 'application/zip');
  assert.equal(r.response.headers.get('Content-Length'), String(made.zip.length));
  assert.equal(r.response.headers.get('Content-Disposition'), 'attachment; filename="one-flame-v9.9.9.zip"');
  assert.equal(r.response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(r.response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual(r.read, [key]);
  assert.deepEqual(r.points, [{ indexes: ['9.9.9'], blobs: ['9.9.9', 'Chrome', 'Windows', 'desktop', 'unknown', '/download/'], doubles: [1] }]);
  assert.deepEqual(r.printed, []);
});

test('a count holds only the six coarse values: nothing about the person or the box', async () => {
  const r = await send({ headers: { 'CF-Connecting-IP': '203.0.113.7', Cookie: 'a=secret', Referer: 'https://oneflamegame.com/de/download/?mail=someone#x', 'Accept-Language': 'de-AT' } });
  assert.deepEqual(r.points[0].blobs, ['9.9.9', 'Chrome', 'Windows', 'desktop', 'unknown', '/de/download/']);
  const kept = JSON.stringify(r.points);
  for (const never of ['203.0.113.7', 'secret', 'someone', 'Mozilla', 'agree', 'yes', 'de-AT']) assert.ok(!kept.includes(never), never);
});

test('only the eight download pages are ever named in a count', async () => {
  const where = async (Referer) => (await send({ headers: { Referer } })).points[0].blobs[5];
  for (const lang of LANGS) assert.equal(await where(`https://oneflamegame.com${lang === 'en' ? '' : `/${lang}`}/download/`), lang === 'en' ? '/download/' : `/${lang}/download/`);
  for (const other of ['https://oneflamegame.com/news/a-post/', 'https://oneflamegame.com/', 'https://oneflamegame.com/download/someone', 'https://example.com/download/', 'not an address']) assert.equal(await where(other), 'other');
  assert.equal(await where(null), 'none');
});

test('bots get the file without being counted, and trouble with counting never stops a download', async () => {
  for (const extra of [{ headers: { 'User-Agent': 'SomeBot/1.0 (crawler)' } }, { env: { DOWNLOADS: undefined } }, { env: { DOWNLOADS: { writeDataPoint() { throw new Error('down'); } } } }]) {
    const r = await send(extra);
    assert.equal(r.response.status, 200);
    assert.ok(r.bytes.equals(made.zip));
    assert.deepEqual(r.points, []);
    assert.deepEqual(r.printed, []);
  }
});

test('browsers that say nothing about where the form was still get the file', async () => {
  for (const headers of [{ Origin: null, Referer: null, 'Sec-Fetch-Site': null }, { Origin: 'null' }, { Origin: 'https://www.oneflamegame.com' }, { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }]) assert.equal((await send({ headers })).response.status, 200);
});

test('a form on some other website is turned away', async () => {
  for (const headers of [{ Origin: 'https://example.com' }, { Origin: 'http://oneflamegame.com' }, { Origin: 'https://oneflamegame.com.example.com' }, { Origin: 'https://oneflamegame.com:8443' }, { Origin: 'rubbish' }, { Origin: null, 'Sec-Fetch-Site': 'cross-site' }]) {
    const r = await send({ headers });
    refused(r, 403);
    assert.deepEqual(r.read, []);
  }
});

test('without the tick, or with any value missing, twice, changed or added, nothing is given out', async () => {
  const bad = ['', 'release=9.9.9&terms=2', 'release=9.9.9&terms=2&agree=', 'release=9.9.9&terms=2&agree=no', 'release=9.9.9&terms=2&agree=YES', 'release=9.9.9&terms=2&agree=on', 'terms=2&agree=yes', 'release=9.9.9&agree=yes',
    'release=9.9.9&terms=2&agree=yes&agree=yes', 'release=9.9.9&terms=2&agree=no&agree=yes', 'release=9.9.9&release=9.9.9&terms=2&agree=yes', 'release=9.9.9&terms=2&agree=yes&more=1', 'release=9.9.9&terms=2&Agree=yes', `release=9.9.9&terms=2&agree=yes&x=${'y'.repeat(400)}`, '{"release":"9.9.9","terms":"2","agree":"yes"}'];
  for (const body of bad) {
    const r = await send({ body });
    refused(r, 400);
    assert.deepEqual(r.read, [], body);
  }
  for (const type of ['application/json', 'text/plain', 'multipart/form-data; boundary=x', 'application/x-www-form-urlencodedx', null]) refused(await send({ headers: { 'Content-Type': type }, body: type ? GOOD : new Uint8Array(Buffer.from(GOOD)) }), 400);
});

test('old terms, and releases that are unknown or not out, stay closed', async () => {
  for (const terms of ['1', '3', '02', '2 ', 'v2']) refused(await send({ body: `release=9.9.9&terms=${terms}&agree=yes` }), 409);
  for (const name of ['9.9.8', '1.0.0', '', '9.9.9 ', '9.9.9.zip', '__proto__', 'constructor', 'toString', '../9.9.9', key]) {
    const r = await send({ body: new URLSearchParams({ release: name, terms: '2', agree: 'yes' }).toString() });
    refused(r, 404);
    assert.deepEqual(r.read, [], name);
  }
});

test('no address gives out a file: not the old ones, not the ZIP, not the bucket, not by GET', async () => {
  for (const path of ['/', '/one-flame-v9.9.9.nes', '/one-flame-v1.0.0.nes', '/one-flame-v9.9.9.zip', `/${key}`, '/get/', '/GET', '/get/9.9.9', '/get?release=9.9.9&terms=2&agree=yes', '/get?', '//get', '/TERMS.txt', '/.well-known/x', '/%67et'].filter((p) => new URL(`https://d.example${p}`).search || p !== '/get?')) {
    for (const method of ['GET', 'HEAD', 'POST']) {
      const r = await send({ path, method });
      refused(r, 404);
      assert.deepEqual(r.read, []);
    }
  }
  for (const method of ['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'PATCH']) {
    const r = await send({ method });
    refused(r, 405);
    assert.equal(r.response.headers.get('Allow'), 'POST');
    assert.equal(r.response.headers.get('Access-Control-Allow-Origin'), null);
    if (method === 'HEAD') assert.equal(r.bytes.length, 0);
  }
});

test('a stored file that is gone, unreadable, cut short or changed is never given out', async () => {
  const changed = Buffer.from(made.zip);
  changed[200] ^= 1;
  for (const stored of [{}, { [key]: new Error('storage down at 10.0.0.1') }, { [key]: made.zip.subarray(0, -1) }, { [key]: changed }]) refused(await send({ stored }), 503);
  refused(await send({ env: { RELEASES_BUCKET: undefined } }), 503);
});

test('what it says is in the language of the page, or of the browser, with the way back', async () => {
  for (const lang of LANGS) {
    const page = `https://oneflamegame.com${lang === 'en' ? '' : `/${lang}`}/download/`;
    const r = await send({ body: '', headers: { Referer: page } });
    assert.match(r.text, new RegExp(`<html lang="${WORDS[lang].html}">`));
    assert.ok(r.text.includes(WORDS[lang].again) && r.text.includes(`href="${page}"`));
  }
  const by = async (say) => /lang="([^"]+)"/.exec((await send({ method: 'GET', headers: { Referer: null, 'Accept-Language': say } })).text)[1];
  assert.equal(await by('pt-PT,pt;q=0.9'), 'pt-BR');
  assert.equal(await by('nl,ja;q=0.5'), 'ja');
  assert.equal(await by('nl'), 'en');
  assert.equal(await by(null), 'en');
  const keys = Object.keys(WORDS.en).join();
  for (const lang of LANGS) assert.equal(Object.keys(WORDS[lang]).join(), keys);
});

test('the packager makes the same plain ZIP every time, with exactly the three files', () => {
  assert.ok(makeRelease(input).zip.equals(made.zip));
  assert.deepEqual(unpack(made.zip).map((f) => [f.name, sha256(f.bytes)]), [['one-flame-v9.9.9.nes', sha256(game)], ['TERMS.txt', sha256(termsTxt)], ['NOTICE.txt', sha256(noticeTxt)]]);
  assert.equal(made.page.zipSha256, sha256(made.zip));
  assert.equal(made.page.gameSha256, sha256(game));
});

test('the packager refuses a wrong file, wrong or old terms, and missing values', () => {
  const no = (change, why) => assert.throws(() => makeRelease({ ...input, ...change }), why);
  no({ game: Buffer.concat([game, Buffer.from([0])]) }, /isn't the approved game file/);
  no({ gameSha256: undefined }, /approved SHA-256/);
  no({ game: termsTxt, gameSha256: sha256(termsTxt) }, /NES game file/);
  no({ termsTxt: noticeTxt }, /TERMS\.txt/);
  no({ noticeTxt: termsTxt }, /NOTICE\.txt/);
  no({ terms: '1' }, /newest version/);
  no({ terms: '3' }, /no version 3/);
  no({ terms: undefined }, /no version/);
  for (const version of [undefined, '', '1.0', 'v1.0.0', '1.0.0/..', '01.0.0']) no({ version }, /must look like/);
});

test('reading a ZIP back stops at anything extra, doubled or changed', () => {
  const three = unpack(made.zip).map((f) => ({ name: f.name, bytes: Buffer.from(f.bytes) }));
  const extra = Buffer.concat([made.zip.subarray(0, 10), Buffer.from('x'), made.zip.subarray(10)]);
  assert.throws(() => unpack(extra));
  assert.throws(() => unpack(Buffer.concat([made.zip, Buffer.from('x')])));
  const changed = Buffer.from(made.zip);
  changed[100] ^= 1;
  assert.throws(() => unpack(changed), /damaged/);
  assert.equal(unpack(pack([...three, three[0]])).length, 4);
});
