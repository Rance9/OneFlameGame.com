// Writes src/fonts/pixelify-sans-cyrillic-<weight>-repaired.woff, the Russian pages' pixel lettering, from the
// installed @fontsource/pixelify-sans. Pixelify Sans, the site's pixel font, has three flaws in its Russian capitals:
// it has no О and no П, and its К carries the accent that belongs on Ќ (whose own slot holds the plain К). These are
// copies of its Cyrillic files, at the two weights the site uses, repaired from the font's own shapes:
//  - О is its Latin O, the same letter shape;
//  - П is its Н's two stems joined by a top bar as thick as its Г's, at the height of its other capitals;
//  - К and Ќ change places.
// Nothing else in the files changes. Pixelify Sans is under the SIL Open Font License, which allows changed copies
// (it reserves no font name); the license is in public/fonts/. site.css uses these files for Russian letters.
// Run it again after updating the font package: node scripts/fonts-ru.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync, deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = join(root, 'node_modules/@fontsource/pixelify-sans/files');
const OUT = join(root, 'src/fonts');
const WEIGHTS = [500, 700];
const O = 0x041e, PE = 0x041f, KA = 0x041a, KJE = 0x040c, EN = 0x041d, GHE = 0x0413, LATIN_O = 0x004f;

// ---------- WOFF 1.0 in and out ----------
function readWoff(buf) {
  if (buf.readUInt32BE(0) !== 0x774f4646) throw new Error('not a WOFF 1.0 file');
  const tables = new Map();
  for (let i = 0, n = buf.readUInt16BE(12); i < n; i++) {
    const p = 44 + i * 20, tag = buf.toString('latin1', p, p + 4);
    const off = buf.readUInt32BE(p + 4), comp = buf.readUInt32BE(p + 8), orig = buf.readUInt32BE(p + 12);
    const data = comp < orig ? inflateSync(buf.subarray(off, off + comp)) : Buffer.from(buf.subarray(off, off + comp));
    if (data.length !== orig) throw new Error(`table ${tag} is ${data.length} bytes, not ${orig}`);
    tables.set(tag, data);
  }
  return { flavor: buf.readUInt32BE(4), tables };
}
const checksum = (b) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + ((b[i] << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0))) >>> 0; return s; };
function writeWoff({ flavor, tables }) {
  const tags = [...tables.keys()].sort(), n = tags.length;
  const head = Buffer.from(tables.get('head')); head.writeUInt32BE(0, 8); tables.set('head', head);
  // the font as it will be once unpacked, for head's whole-font checksum
  let sel = 0; while (1 << (sel + 1) <= n) sel++;
  const dir = Buffer.alloc(12 + n * 16);
  dir.writeUInt32BE(flavor, 0); dir.writeUInt16BE(n, 4); dir.writeUInt16BE((1 << sel) * 16, 6); dir.writeUInt16BE(sel, 8); dir.writeUInt16BE(n * 16 - (1 << sel) * 16, 10);
  const sums = new Map(); let at = dir.length;
  tags.forEach((tag, i) => {
    const d = tables.get(tag), p = 12 + i * 16; sums.set(tag, checksum(d));
    dir.write(tag, p, 'latin1'); dir.writeUInt32BE(sums.get(tag), p + 4); dir.writeUInt32BE(at, p + 8); dir.writeUInt32BE(d.length, p + 12);
    at += (d.length + 3) & ~3;
  });
  let whole = checksum(dir); for (const t of tags) whole = (whole + sums.get(t)) >>> 0;
  head.writeUInt32BE((0xb1b0afba - whole) >>> 0, 8);
  const woffDir = Buffer.alloc(n * 20), parts = []; let pos = 44 + woffDir.length;
  tags.forEach((tag, i) => {
    const d = tables.get(tag), z = deflateSync(d, { level: 9 }), stored = z.length < d.length ? z : d, p = i * 20;
    woffDir.write(tag, p, 'latin1'); woffDir.writeUInt32BE(pos, p + 4); woffDir.writeUInt32BE(stored.length, p + 8); woffDir.writeUInt32BE(d.length, p + 12); woffDir.writeUInt32BE(sums.get(tag), p + 16);
    const padded = Buffer.alloc((stored.length + 3) & ~3); stored.copy(padded); parts.push(padded); pos += padded.length;
  });
  const h = Buffer.alloc(44);
  h.writeUInt32BE(0x774f4646, 0); h.writeUInt32BE(flavor, 4); h.writeUInt32BE(pos, 8); h.writeUInt16BE(n, 12); h.writeUInt32BE(at, 16); h.writeUInt16BE(1, 20);
  return Buffer.concat([h, woffDir, ...parts]);
}

// ---------- the tables this touches ----------
function readCmap(tables) {
  const t = tables.get('cmap'), map = new Map();
  for (let i = 0, n = t.readUInt16BE(2); i < n; i++) {
    const off = t.readUInt32BE(8 + i * 8);
    if (t.readUInt16BE(4 + i * 8) !== 3 || t.readUInt16BE(6 + i * 8) !== 1) continue;
    if (t.readUInt16BE(off) !== 4) throw new Error('expected a format 4 cmap');
    const seg = t.readUInt16BE(off + 6) / 2, E = off + 14, S = E + seg * 2 + 2, D = S + seg * 2, R = D + seg * 2;
    for (let s = 0; s < seg; s++) {
      const end = t.readUInt16BE(E + s * 2), start = t.readUInt16BE(S + s * 2), delta = t.readUInt16BE(D + s * 2), ro = t.readUInt16BE(R + s * 2);
      for (let c = start; c <= end && c !== 0xffff; c++) {
        const g = ro ? t.readUInt16BE(R + s * 2 + ro + (c - start) * 2) : c;
        if (ro && !g) continue;
        if ((g + delta) & 0xffff) map.set(c, (g + delta) & 0xffff);
      }
    }
  }
  if (!map.size) throw new Error('no Windows Unicode cmap');
  return map;
}
function writeCmap(map) {
  const segs = [];
  for (const c of [...map.keys()].sort((a, b) => a - b)) {
    if (c > 0xffff) throw new Error('a letter outside the format 4 range');
    const g = map.get(c), last = segs.at(-1);
    if (last && c === last.end + 1 && g === last.gid + c - last.start) last.end = c; else segs.push({ start: c, end: c, gid: g });
  }
  segs.push({ start: 0xffff, end: 0xffff, gid: 0 });
  const n = segs.length, len = 16 + n * 8, sub = Buffer.alloc(len);
  let sel = 0; while (1 << (sel + 1) <= n) sel++;
  sub.writeUInt16BE(4, 0); sub.writeUInt16BE(len, 2); sub.writeUInt16BE(n * 2, 6); sub.writeUInt16BE(2 << sel, 8); sub.writeUInt16BE(sel, 10); sub.writeUInt16BE(n * 2 - (2 << sel), 12);
  segs.forEach((s, i) => {
    sub.writeUInt16BE(s.end, 14 + i * 2);
    sub.writeUInt16BE(s.start, 16 + n * 2 + i * 2);
    sub.writeUInt16BE(s.start === 0xffff ? 1 : (s.gid - s.start) & 0xffff, 16 + n * 4 + i * 2);
  });
  const head = Buffer.alloc(20);
  head.writeUInt16BE(2, 2);
  head.writeUInt16BE(0, 4); head.writeUInt16BE(3, 6); head.writeUInt32BE(20, 8);
  head.writeUInt16BE(3, 12); head.writeUInt16BE(1, 14); head.writeUInt32BE(20, 16);
  return Buffer.concat([head, sub]);
}
function readGlyphs(t) {
  const long = t.get('head').readInt16BE(50) === 1, n = t.get('maxp').readUInt16BE(4), loca = t.get('loca'), glyf = t.get('glyf');
  const at = (i) => (long ? loca.readUInt32BE(i * 4) : loca.readUInt16BE(i * 2) * 2);
  return Array.from({ length: n }, (_, g) => Buffer.from(glyf.subarray(at(g), at(g + 1))));
}
function readMetrics(t, n) {
  const hmtx = t.get('hmtx'), nh = t.get('hhea').readUInt16BE(34);
  return Array.from({ length: n }, (_, g) => ({ adv: hmtx.readUInt16BE(Math.min(g, nh - 1) * 4), lsb: g < nh ? hmtx.readInt16BE(g * 4 + 2) : hmtx.readInt16BE(nh * 4 + (g - nh) * 2) }));
}
function outline(data) {
  if (!data.length) return [];
  const nc = data.readInt16BE(0);
  if (nc < 0) throw new Error('unexpected composite glyph');
  let p = 10; const ends = [];
  for (let i = 0; i < nc; i++, p += 2) ends.push(data.readUInt16BE(p));
  p += 2 + data.readUInt16BE(p);
  const flags = [];
  while (flags.length < ends[nc - 1] + 1) { const f = data[p++]; flags.push(f); if (f & 8) for (let r = data[p++]; r > 0; r--) flags.push(f); }
  if (flags.some((f) => !(f & 1))) throw new Error('unexpected curve in a pixel letter');
  const read = (short, same) => { let v = 0; return flags.map((f) => { if (f & short) { const d = data[p++]; v += f & same ? d : -d; } else if (!(f & same)) { v += data.readInt16BE(p); p += 2; } return v; }); };
  const xs = read(2, 16), ys = read(4, 32);
  const contours = []; let s = 0;
  for (const e of ends) { contours.push(xs.slice(s, e + 1).map((x, k) => [x, ys[s + k]])); s = e + 1; }
  return contours;
}
function encodeGlyph(contours) {
  const pts = contours.flat(), xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  const flags = [], xb = [], yb = [];
  let px = 0, py = 0;
  for (const [x, y] of pts) {
    let f = 1;
    const dx = x - px, dy = y - py; px = x; py = y;
    if (dx === 0) f |= 16; else if (Math.abs(dx) < 256) { f |= 2 | (dx > 0 ? 16 : 0); xb.push(Math.abs(dx)); } else xb.push(dx >> 8 & 0xff, dx & 0xff);
    if (dy === 0) f |= 32; else if (Math.abs(dy) < 256) { f |= 4 | (dy > 0 ? 32 : 0); yb.push(Math.abs(dy)); } else yb.push(dy >> 8 & 0xff, dy & 0xff);
    flags.push(f);
  }
  const head = Buffer.alloc(10 + contours.length * 2 + 2);
  head.writeInt16BE(contours.length, 0);
  head.writeInt16BE(Math.min(...xs), 2); head.writeInt16BE(Math.min(...ys), 4); head.writeInt16BE(Math.max(...xs), 6); head.writeInt16BE(Math.max(...ys), 8);
  let end = -1; contours.forEach((c, i) => { end += c.length; head.writeUInt16BE(end, 10 + i * 2); });
  const body = Buffer.concat([head, Buffer.from(flags), Buffer.from(xb), Buffer.from(yb)]);
  return Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)]);
}
const box = (g) => (g.length ? { xMin: g.readInt16BE(2), yMin: g.readInt16BE(4), xMax: g.readInt16BE(6), yMax: g.readInt16BE(8), contours: g.readInt16BE(0) } : null);
const pointCount = (g) => (g.length ? g.readUInt16BE(10 + (g.readInt16BE(0) - 1) * 2) + 1 : 0);

// ---------- П from Н and Г ----------
function drawPe(en, ghe) {
  const [h] = en, [g] = ghe;
  if (en.length !== 1 || h.length !== 12 || ghe.length !== 1 || g.length !== 6) throw new Error('Н or Г is not the simple pixel shape this expects');
  const hx = [...new Set(h.map((q) => q[0]))].sort((a, b) => a - b), hy = [...new Set(h.map((q) => q[1]))].sort((a, b) => a - b);
  const gy = [...new Set(g.map((q) => q[1]))].sort((a, b) => a - b);
  if (hx.length !== 4 || hy.length !== 4 || gy.length !== 3) throw new Error('Н or Г is not the simple pixel shape this expects');
  const [left, leftIn, rightIn, right] = hx, bottom = hy[0], top = hy[3], bar = gy[2] - gy[1];
  // clockwise, as TrueType draws filled shapes: up the left stem, across the top, down the right stem, back under the bar
  return [[[left, bottom], [left, top], [right, top], [right, bottom], [rightIn, bottom], [rightIn, top - bar], [leftIn, top - bar], [leftIn, bottom]]];
}

function repair(weight) {
  const cyr = readWoff(readFileSync(join(FILES, `pixelify-sans-cyrillic-${weight}-normal.woff`)));
  const lat = readWoff(readFileSync(join(FILES, `pixelify-sans-latin-${weight}-normal.woff`)));
  const t = cyr.tables;
  for (const tag of ['fvar', 'gvar', 'hdmx', 'LTSH', 'VDMX', 'DSIG', 'CFF ']) if (t.has(tag)) throw new Error(`the Cyrillic file has a ${tag} table, which this doesn't handle`);
  if (t.get('head').readUInt16BE(18) !== lat.tables.get('head').readUInt16BE(18)) throw new Error('the Latin and Cyrillic files differ in units per em');
  const cmap = readCmap(t), glyphs = readGlyphs(t), n = glyphs.length, metrics = readMetrics(t, n);
  if (cmap.has(O) || cmap.has(PE)) throw new Error('the font now has its own О or П: check whether it still needs repairing');
  const ka = cmap.get(KA), kje = cmap.get(KJE);
  if (!(outline(glyphs[ka]).length === 2 && outline(glyphs[kje]).length === 1)) throw new Error('К and Ќ no longer look swapped: check whether the font still needs repairing');
  // О: the Latin O
  const latCmap = readCmap(lat.tables), latGlyphs = readGlyphs(lat.tables), latO = latCmap.get(LATIN_O);
  const latMetrics = readMetrics(lat.tables, latGlyphs.length)[latO];
  outline(latGlyphs[latO]);
  glyphs.push(latGlyphs[latO]); metrics.push(latMetrics); cmap.set(O, n);
  // П: Н's stems with Г's bar
  glyphs.push(encodeGlyph(drawPe(outline(glyphs[cmap.get(EN)]), outline(glyphs[cmap.get(GHE)]))));
  metrics.push({ ...metrics[cmap.get(EN)] }); cmap.set(PE, n + 1);
  // К and Ќ change places
  cmap.set(KA, kje); cmap.set(KJE, ka);
  const total = glyphs.length;

  // glyf and loca
  const offsets = [0]; for (const g of glyphs) offsets.push(offsets.at(-1) + g.length);
  const long = offsets.at(-1) > 0x1fffe;
  const loca = Buffer.alloc((total + 1) * (long ? 4 : 2));
  offsets.forEach((o, i) => (long ? loca.writeUInt32BE(o, i * 4) : loca.writeUInt16BE(o / 2, i * 2)));
  t.set('glyf', Buffer.concat(glyphs)); t.set('loca', loca);
  // hmtx: every glyph with its own width
  const hmtx = Buffer.alloc(total * 4);
  metrics.forEach((m, i) => { hmtx.writeUInt16BE(m.adv, i * 4); hmtx.writeInt16BE(m.lsb, i * 4 + 2); });
  t.set('hmtx', hmtx);
  const boxes = glyphs.map(box);
  boxes.forEach((b, i) => { if (b && b.xMin !== metrics[i].lsb) throw new Error(`glyph ${i}: its left side bearing isn't its left edge`); });
  const drawn = boxes.map((b, i) => [b, metrics[i]]).filter(([b]) => b);
  const hhea = Buffer.from(t.get('hhea'));
  hhea.writeUInt16BE(Math.max(...metrics.map((m) => m.adv)), 10);
  hhea.writeInt16BE(Math.min(...drawn.map(([b]) => b.xMin)), 12);
  hhea.writeInt16BE(Math.min(...drawn.map(([b, m]) => m.adv - b.xMax)), 14);
  hhea.writeInt16BE(Math.max(...drawn.map(([b]) => b.xMax)), 16);
  hhea.writeUInt16BE(total, 34); t.set('hhea', hhea);
  // maxp, head
  const maxp = Buffer.from(t.get('maxp'));
  maxp.writeUInt16BE(total, 4);
  maxp.writeUInt16BE(Math.max(maxp.readUInt16BE(6), ...glyphs.map(pointCount)), 6);
  maxp.writeUInt16BE(Math.max(maxp.readUInt16BE(8), ...drawn.map(([b]) => b.contours)), 8);
  t.set('maxp', maxp);
  const head = Buffer.from(t.get('head'));
  head.writeInt16BE(Math.min(...drawn.map(([b]) => b.xMin)), 36); head.writeInt16BE(Math.min(...drawn.map(([b]) => b.yMin)), 38);
  head.writeInt16BE(Math.max(...drawn.map(([b]) => b.xMax)), 40); head.writeInt16BE(Math.max(...drawn.map(([b]) => b.yMax)), 42);
  head.writeInt16BE(long ? 1 : 0, 50); t.set('head', head);
  // cmap
  t.set('cmap', writeCmap(cmap));
  // post: names for the two new glyphs, and К's and Ќ's names follow their letters
  const post = t.get('post');
  if (post.readUInt32BE(0) === 0x00020000) {
    const count = post.readUInt16BE(32), idx = Array.from({ length: count }, (_, i) => post.readUInt16BE(34 + i * 2));
    const strings = post.subarray(34 + count * 2); let names = 0;
    for (let p = 0; p < strings.length; p += strings[p] + 1) names++;
    [idx[ka], idx[kje]] = [idx[kje], idx[ka]];
    idx.push(258 + names, 259 + names);
    const out = Buffer.alloc(34 + idx.length * 2);
    post.copy(out, 0, 0, 32); out.writeUInt16BE(idx.length, 32); idx.forEach((v, i) => out.writeUInt16BE(v, 34 + i * 2));
    const pascal = (s) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s, 'latin1')]);
    t.set('post', Buffer.concat([out, strings, pascal('uni041E'), pascal('uni041F')]));
  } else if (post.readUInt32BE(0) !== 0x00030000) throw new Error('unexpected post table version');
  return { file: writeWoff(cyr), pe: outline(glyphs[n + 1])[0], added: total - n };
}

// ---------- write, then read back and check ----------
mkdirSync(OUT, { recursive: true });
for (const weight of WEIGHTS) {
  const { file, pe } = repair(weight);
  const path = join(OUT, `pixelify-sans-cyrillic-${weight}-repaired.woff`);
  writeFileSync(path, file);
  const back = readWoff(readFileSync(path)).tables, orig = readWoff(readFileSync(join(FILES, `pixelify-sans-cyrillic-${weight}-normal.woff`))).tables;
  const c = readCmap(back), oc = readCmap(orig), g = readGlyphs(back), og = readGlyphs(orig);
  const same = [...oc.keys()].filter((k) => k !== KA && k !== KJE).every((k) => g[c.get(k)].equals(og[oc.get(k)]));
  if (!same || !g[c.get(KA)].equals(og[oc.get(KJE)]) || !g[c.get(KJE)].equals(og[oc.get(KA)]) || c.size !== oc.size + 2) throw new Error(`${weight}: the read-back check failed`);
  console.log(`${weight}: ${path.slice(root.length + 1).replace(/\\/g, '/')} (${file.length} bytes): О and П added, К and Ќ swapped, every other letter unchanged; П = ${pe.map((q) => q.join(',')).join(' ')}`);
}
