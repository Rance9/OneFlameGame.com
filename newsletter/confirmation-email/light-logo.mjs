// Makes the logo for the light email from the site's own logo (public/img/one-flame-logo.png).
// The logo was drawn on black and cut out, so the gaps between each letter and its red outline are see-through: on the
// site they show the night sky, which is how the logo is meant to look. On a white email those gaps turn white and the
// logo falls apart. This paints the see-through pixels inside the logo with the site's night color and keeps everything
// outside it clear, so the logo looks as it does on the site, with no dark box around it.
//  - The letters themselves: the logo's shape minus anything thinner than 12 x 10 pixels (the outline and its specks).
//  - Inside the logo: every see-through pixel within two of the logo's own pixels of a letter (8 image pixels across,
//    6 up and down: its pixels are 4 wide and about 3 tall), plus everything that band and the outline close in, plus
//    short pockets left between that and the outline. Where the outline has a gap, the night band ends the letter instead.
//  - The logo's 1-pixel rows that are half color and half black become half-strength color where they now meet the
//    clear outside, so they fade into the email's white as they did into black.
// Checked on the way out: shown on the night color, the new logo matches the original pixel for pixel, within a few
// shades on those softened rows.
import { inflateSync, deflateSync, crc32 } from 'node:zlib';

const NIGHT = '#05070d'; // --night in src/styles/site.css

// ---------- PNG, 8-bit RGBA only (what the logo is) ----------
function readPng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('logo: not a PNG');
  let o = 8, w = 0, h = 0; const idat = [], keep = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8), body = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      w = body.readUInt32BE(0); h = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error('logo: expected an 8-bit RGBA, non-interlaced PNG');
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'sRGB') keep.push({ type, body: Buffer.from(body) });
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * 4, px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? px[dst + x - 4] : 0, b = y ? px[dst - stride + x] : 0, c = x >= 4 && y ? px[dst - stride + x - 4] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[dst + x] = v & 255;
    }
  }
  return { w, h, px, keep };
}

function writePng(w, h, px, keep) {
  const stride = w * 4, raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    // each row stored as-is or as its difference from the row above, whichever looks smaller; always the same bytes
    let plain = 0, diff = 0;
    for (let x = 0; x < stride; x++) { const v = px[y * stride + x], d = (v - (y ? px[(y - 1) * stride + x] : 0)) & 255; plain += Math.min(v, 256 - v); diff += Math.min(d, 256 - d); }
    const up = y > 0 && diff < plain; raw[y * (stride + 1)] = up ? 2 : 0;
    for (let x = 0; x < stride; x++) raw[y * (stride + 1) + 1 + x] = up ? (px[y * stride + x] - px[(y - 1) * stride + x]) & 255 : px[y * stride + x];
  }
  const chunk = (type, body) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const tb = Buffer.concat([Buffer.from(type, 'latin1'), body]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(tb));
    return Buffer.concat([len, tb, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...keep.map((c) => chunk(c.type, c.body)), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- the light logo ----------
export function logoForLightBackground(png) {
  const { w, h, px, keep } = readPng(png);
  const N = w * h;
  const opaque = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const a = px[i * 4 + 3];
    if (a !== 0 && a !== 255) throw new Error('logo: expected only fully clear or fully solid pixels');
    opaque[i] = a ? 1 : 0;
  }

  // the letters: an opening with a 12 x 10 box (the union of every such box that fits inside the logo's shape)
  const box = (src, bw, bh, erode) => {
    const across = new Uint8Array(N), out = new Uint8Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = erode;
      for (let k = 0; k < bw; k++) { const xx = erode ? x + k : x - k; const s = xx >= 0 && xx < w && src[y * w + xx]; if (erode ? !s : s) { v = 1 - erode; break; } }
      across[y * w + x] = v;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = erode;
      for (let k = 0; k < bh; k++) { const yy = erode ? y + k : y - k; const s = yy >= 0 && yy < h && across[yy * w + x]; if (erode ? !s : s) { v = 1 - erode; break; } }
      out[y * w + x] = v;
    }
    return out;
  };
  const letter = box(box(opaque, 12, 10, 1), 12, 10, 0);

  // the night band: see-through pixels within 8 across and 6 up or down of a letter
  const RX = 8, RY = 6;
  const band = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (opaque[y * w + x]) continue;
    near: for (let yy = Math.max(0, y - RY); yy <= Math.min(h - 1, y + RY); yy++) for (let xx = Math.max(0, x - RX); xx <= Math.min(w - 1, x + RX); xx++) if (letter[yy * w + xx]) { band[y * w + x] = 1; break near; }
  }

  // inside: whatever can't be reached from the picture's edge without crossing the logo or the band
  const outside = new Uint8Array(N), stack = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const i = stack.pop(); if (outside[i] || opaque[i] || band[i]) continue;
    outside[i] = 1; const x = i % w;
    if (x > 0) stack.push(i - 1); if (x < w - 1) stack.push(i + 1); if (i >= w) stack.push(i - w); if (i < N - w) stack.push(i + w);
  }
  const paint = new Uint8Array(N);
  for (let i = 0; i < N; i++) paint[i] = !opaque[i] && !outside[i] ? 1 : 0;

  // pockets: a short clear run in a row or column with night (or a letter) at one end and the outline at the other, or
  // night at both ends, where every pixel of the run also has something solid beside it. A run with outline at both
  // ends is a real gap in the logo, and a run with clear space on both sides is open background; both stay clear.
  // Rows: up to 8 pixels (4 with night at both ends). Columns: up to 6 (12 with night at both ends).
  let pockets = 0;
  for (let pass = 0, before = -1; before !== pockets; pass++) {
    if (pass === 12) throw new Error('logo: pocket filling did not settle');
    before = pockets;
    for (const [limit, limitBoth, step, count, lineStep, lines, rows] of [[8, 4, 1, w, w, h, true], [6, 12, w, h, 1, w, false]]) {
      const kind = Uint8Array.from({ length: N }, (_, i) => (paint[i] || letter[i] ? 2 : opaque[i] ? 1 : 0));
      const solid = (j) => kind[j] > 0;
      for (let line = 0; line < lines; line++) {
        const start = line * lineStep;
        for (let k = 0; k < count; k++) {
          const i = start + k * step; if (!kind[i]) continue;
          let e = k + 1; while (e < count && !kind[start + e * step]) e++;
          const gap = e - k - 1, ends = kind[i] + (e < count ? kind[start + e * step] : 0);
          if (gap > 0 && e < count && ((ends === 3 && gap <= limit) || (ends === 4 && gap <= limitBoth))) {
            let pocket = true;
            for (let m = k + 1; m < e && pocket; m++) {
              const j = start + m * step, x = j % w;
              const beside = rows ? (j >= w && solid(j - w)) || (j < N - w && solid(j + w)) : (x > 0 && solid(j - 1)) || (x < w - 1 && solid(j + 1));
              if (!beside) pocket = false;
            }
            if (pocket) for (let m = k + 1; m < e; m++) { paint[start + m * step] = 1; pockets++; }
          }
          k = e - 1;
        }
      }
    }
  }

  const night = [1, 3, 5].map((k) => parseInt(NIGHT.slice(k, k + 2), 16));
  const out = new Uint8Array(px);
  let painted = 0;
  for (let i = 0; i < N; i++) if (paint[i]) { out.set([...night, 255], i * 4); painted++; }

  // half-black rows meeting the clear outside: the color beyond them at half strength
  let softened = 0;
  for (let i = 0; i < N; i++) {
    if (!opaque[i]) continue;
    const up = i >= w ? i - w : -1, down = i < N - w ? i + w : -1;
    for (const [clear, color] of [[up, down], [down, up]]) {
      if (clear < 0 || color < 0 || opaque[clear] || paint[clear] || !opaque[color]) continue;
      const c = [0, 1, 2].map((k) => px[color * 4 + k]);
      if (c.some((v) => v > 40) && [0, 1, 2].every((k) => Math.abs(px[i * 4 + k] - c[k] / 2) <= 1)) { out.set([...c, 128], i * 4); softened++; break; }
    }
  }

  // the check: both logos shown on the night color
  let worst = 0;
  for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) {
    const was = opaque[i] ? px[i * 4 + k] : night[k];
    const a = out[i * 4 + 3], now = Math.round((out[i * 4 + k] * a + night[k] * (255 - a)) / 255);
    worst = Math.max(worst, Math.abs(was - now));
  }
  if (worst > 8) throw new Error(`logo: on the night color the light logo differs from the original by ${worst} shades (limit 8)`);

  return { png: writePng(w, h, out, keep), painted, pockets, softened, worst };
}
