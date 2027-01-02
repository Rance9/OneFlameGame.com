// Packs one approved game file with its terms into the ZIP people download, and prints the two records that go with it.
// It sends nothing anywhere and changes nothing in this project.
//
// usage: node make-release.mjs <game file> --version 1.0.0 --game-sha256 <approved SHA-256> --terms 2 --texts <folder> --out <folder>
//   --texts  a folder with that version's TERMS.txt and NOTICE.txt, such as <built site>/terms/v2
//   --out    a folder outside every repository: the ZIP holds the game, so it must never be committed
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { crc32 } from 'node:zlib';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const u16 = (n) => [n & 255, (n >>> 8) & 255];
const u32 = (n) => [...u16(n & 0xffff), ...u16(n >>> 16)];
// January 1, 1980, the first date a ZIP can hold: the same files always make the same ZIP
const WHEN = [...u16(0), ...u16(0x21)];

/** A plain ZIP with the files just as they are (method 0), in the order given. */
export function pack(files) {
  const parts = [];
  const list = [];
  let at = 0;
  for (const { name, bytes } of files) {
    const title = Buffer.from(name, 'ascii');
    const facts = [...u16(20), ...u16(0), ...u16(0), ...WHEN, ...u32(crc32(bytes)), ...u32(bytes.length), ...u32(bytes.length), ...u16(title.length), ...u16(0)];
    parts.push(Buffer.from([0x50, 0x4b, 3, 4, ...facts]), title, bytes);
    list.push(Buffer.from([0x50, 0x4b, 1, 2, ...u16(20), ...facts, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(at)]), title);
    at += 30 + title.length + bytes.length;
  }
  const index = Buffer.concat(list);
  return Buffer.concat([...parts, index, Buffer.from([0x50, 0x4b, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(index.length), ...u32(at), ...u16(0)])]);
}

/** Reads such a ZIP back from its bytes alone, and stops at anything that isn't exactly one plain file after another. */
export function unpack(zip) {
  const end = zip.length - 22;
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50 || zip.readUInt16LE(end + 20)) throw new Error('The ZIP has no proper end.');
  const files = [];
  let entry = zip.readUInt32LE(end + 16);
  let at = 0;
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const length = zip.readUInt16LE(entry + 28);
    const name = zip.toString('latin1', entry + 46, entry + 46 + length);
    const size = zip.readUInt32LE(entry + 24);
    const start = zip.readUInt32LE(entry + 42);
    if (zip.readUInt32LE(entry) !== 0x02014b50 || zip.readUInt32LE(start) !== 0x04034b50 || start !== at) throw new Error(`The ZIP's list is wrong at ${name}.`);
    if (zip.readUInt16LE(entry + 8) || zip.readUInt16LE(entry + 10) || zip.readUInt32LE(entry + 20) !== size) throw new Error(`${name} isn't stored as it is.`);
    if (zip.toString('latin1', start + 30, start + 30 + length) !== name || zip.readUInt16LE(start + 28)) throw new Error(`${name} has two names.`);
    const bytes = zip.subarray(start + 30 + length, start + 30 + length + size);
    if (bytes.length !== size || crc32(bytes) !== zip.readUInt32LE(entry + 16)) throw new Error(`${name} is damaged.`);
    files.push({ name, bytes });
    at = start + 30 + length + size;
    entry += 46 + length;
  }
  if (at !== zip.readUInt32LE(end + 16) || entry !== end) throw new Error('The ZIP holds something more than its files.');
  return files;
}

/** The ZIP and its two records, or an error that says what doesn't match. */
export function makeRelease({ game, version, gameSha256, terms, termsTxt, noticeTxt, versions }) {
  const fail = (why) => { throw new Error(why); };
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? '')) fail('The version must look like 1.0.0.');
  if (!/^[0-9a-f]{64}$/.test(gameSha256 ?? '')) fail('The approved SHA-256 of the game file is needed.');
  if (sha256(game) !== gameSha256) fail(`This isn't the approved game file: its SHA-256 is ${sha256(game)}.`);
  if (game.length < 16 || game.toString('latin1', 0, 4) !== 'NES\x1a') fail('This isn’t an NES game file.');
  const sums = Object.hasOwn(versions, terms ?? '') ? versions[terms] : fail(`There is no version ${terms} of the terms.`);
  if (terms !== Object.keys(versions).sort((a, b) => b - a)[0]) fail(`Version ${terms} isn't the newest version of the terms.`);
  if (sha256(termsTxt) !== sums.termsSha256) fail(`TERMS.txt isn't version ${terms} of the terms.`);
  if (sha256(noticeTxt) !== sums.noticeSha256) fail(`NOTICE.txt isn't version ${terms} of the notice.`);

  const files = [{ name: `one-flame-v${version}.nes`, bytes: game }, { name: 'TERMS.txt', bytes: termsTxt }, { name: 'NOTICE.txt', bytes: noticeTxt }];
  const zip = pack(files);
  const back = unpack(zip);
  if (back.length !== 3 || back.some((f, i) => f.name !== files[i].name || !f.bytes.equals(files[i].bytes))) fail('The ZIP doesn’t give back the same three files.');

  const zipName = `one-flame-v${version}.zip`;
  return {
    zip,
    zipName,
    // for the download service, in src/releases.js
    service: { [version]: { open: true, terms, zipName, zipBytes: zip.length, zipSha256: sha256(zip), gameName: files[0].name, gameBytes: game.length, gameSha256, termsSha256: sums.termsSha256, noticeSha256: sums.noticeSha256 } },
    // for the download page, in src/data/release.json
    page: { released: true, version, terms: Number(terms), zipName, zipSizeText: `${Math.ceil(zip.length / 1024)} KB`, zipSha256: sha256(zip), gameName: files[0].name, gameSha256 },
  };
}

/** The repository a folder is in, if any. */
function repository(folder) {
  for (let at = resolve(folder); ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at;
    if (at === dirname(at)) return null;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values: v, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(['version', 'game-sha256', 'terms', 'texts', 'out'].map((k) => [k, { type: 'string' }])) });
    if (positionals.length !== 1 || !v.texts || !v.out) throw new Error('See the top of this file for what to type.');
    const repo = repository(v.out);
    if (repo) throw new Error(`--out is inside the repository ${repo}. The ZIP holds the game, so choose a folder outside every repository.`);
    const versions = JSON.parse(readFileSync(new URL('../../src/data/terms-versions.json', import.meta.url), 'utf8'));
    const made = makeRelease({ game: readFileSync(positionals[0]), version: v.version, gameSha256: v['game-sha256'], terms: v.terms, termsTxt: readFileSync(join(v.texts, 'TERMS.txt')), noticeTxt: readFileSync(join(v.texts, 'NOTICE.txt')), versions });
    mkdirSync(v.out, { recursive: true });
    const to = join(v.out, made.zipName);
    if (existsSync(to) && !readFileSync(to).equals(made.zip)) throw new Error(`${to} is already there and is a different file.`);
    writeFileSync(to, made.zip);
    console.log(`Made ${to}\n\nFor cloudflare/download-counter/src/releases.js:\n${JSON.stringify(made.service, null, 2)}\n\nFor src/data/release.json, once the service has the file:\n${JSON.stringify(made.page)}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
