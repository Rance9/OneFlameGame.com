// Builds the two emails Buttondown sends to someone who signs up for the One Flame newsletter, each in its own folder:
//  confirmation-email/  asks them to confirm their address (double opt-in); publish.mjs also makes it Buttondown's
//                       reminder for anyone who hasn't confirmed after 24 hours;
//  welcome-email/       comes once they have confirmed, with a button to the site's news page in their language and a
//                       link to unsubscribe.
// For each email:
//  1. Makes the logo for the email's white page from the site's logo (light-logo.mjs explains how). The logo is the
//     email's only picture: the title and the button are real text, in the site's colors. They were pictures of the
//     site's pixel fonts (Gmail and most other mail apps load no web fonts), and Gmail put that version in spam as
//     "similar to messages that were identified as spam": a mail filter can't read pictures, Gmail hides them in spam,
//     and the plain-text copy Buttondown makes of each email was mostly picture addresses. --pictures builds the
//     picture version again (see "the lettering" below).
//  2. Writes body.html (the email's content, for Buttondown's standard layout on the Standard plan), email.html (the
//     same as a whole page, for Buttondown's bare "naked" layout, which needs the Professional plan) and subject.txt.
//     Their Django tags pick the language Buttondown has for the subscriber (subscriber.metadata.lang, sent by the
//     newsletter gate), with English for anyone else.
// The pictures go in the site's public/email/<email folder>/, so the site serves them from oneflamegame.com/email/:
// an email whose pictures and links are all on Buttondown's shared addresses looks like every other Buttondown sender's
// to a mail filter. Each email's sizes.json lists them. They appear as __IMG_name__ until publish.mjs puts in their
// addresses.
// The lettering (--pictures only): drawn as images in all eight languages with the site's own fonts. Russian: Pixelify
// Sans, the site's pixel font for Cyrillic, has no capital О or П, and its К carries the accent that belongs on Ќ (whose
// own slot holds the plain К). The Russian lettering works around all three: Latin O (the same letter shape), the plain
// К from Ќ's slot, and a П painted in from the font's own Н (crossbar out) and Г (top bar). Every other letter of the
// lettering is checked against the font that draws it: a letter the font doesn't have stops the build, instead of
// slipping into the picture from some other font. This needs the installed Microsoft Edge and the site's node_modules.
// Downloads nothing.
// usage: node newsletter/build.mjs [--pictures] [--tmp <folder for Edge's throwaway profile>] [--preview <folder>]
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname, normalize, extname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { launch, sweep } from './edge.mjs';
import { logoForLightBackground } from './light-logo.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = normalize(join(here, '..'));
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const tmp = arg('--tmp', tmpdir());
const previewDir = arg('--preview', null);
const pictures = process.argv.includes('--pictures');

const LANGS = ['en', 'es', 'fr', 'de', 'it', 'pt-br', 'ru', 'ja'];
const HTML_LANG = { 'pt-br': 'pt-BR' };
// the sign-up form's own promise, word for word, in every language
const fine = JSON.parse(readFileSync(join(root, 'src', 'i18n', 'more-text.json'), 'utf8')).strings['signup.fine'];

// A light email, matching the light layout Buttondown puts around it (its page is #fafafa), with the site's own
// colors where they fit: the button's ember and ink, and the site's deep navy card color (src/styles/site.css) for
// the title. The link color is a darker ember that stays readable on light gray.
const C = { page: '#fafafa', card: '#ffffff', line: '#e4e7ec', title: '#0f1626', ink: '#1f2733', dim: '#5c6677', link: '#a85300', ember: '#f08a24', emberInk: '#1a0f02' };
const SANS = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,'Hiragino Kaku Gothic ProN','Hiragino Sans',Meiryo,sans-serif";
const site = (l) => (l === 'en' ? 'https://oneflamegame.com/' : `https://oneflamegame.com/${l}/`);
const news = (l) => `${site(l)}news/`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// a line whose [bracketed words] become a link
const linked = (text, href) => {
  const html = esc(text).replace(/\[([^\]]+)\]/, `<a href="${href}" style="color:${C.link};text-decoration:underline;">$1</a>`);
  if (!html.includes('<a ')) throw new Error(`no [link words] in: ${text}`);
  return html;
};

// What each email says, and where its button goes. `small` is the small print under the button; `variables` are the
// Buttondown template variables the email must use (publish.mjs checks them too).
const EMAILS = [
  {
    folder: 'confirmation-email',
    href: () => '{{ confirmation_url }}',
    small: (s, pick, p) => [p(14, C.dim, '24px 0 0', pick((l) => esc(s.fine[l]))), p(14, C.dim, '10px 0 0', pick((l) => esc(s.ignore[l])))],
    variables: ['{{ confirmation_url }}'],
  },
  {
    folder: 'welcome-email',
    href: (pick) => pick(news),
    small: (s, pick, p) => [p(14, C.dim, '24px 0 0', pick((l) => esc(s.fine[l]))), p(14, C.dim, '10px 0 0', pick((l) => linked(s.unsubscribe[l], '{{ unsubscribe_url }}')))],
    variables: ['{{ unsubscribe_url }}'],
  },
];
for (const e of EMAILS) {
  e.dir = join(here, e.folder);
  e.imagesDir = join(root, 'public', 'email', e.folder);
  e.strings = JSON.parse(readFileSync(join(e.dir, 'strings.json'), 'utf8'));
  e.strings.fine = fine;
  for (const [key, byLang] of Object.entries(e.strings)) for (const l of LANGS) if (!byLang?.[l]) throw new Error(`${e.folder} strings: ${key} has no ${l}`);
}

// the lettering's markup, with the Russian repairs described at the top
const letteringHtml = (text) => [...text].map((ch) => (ch === 'О' ? '<span class="lo">O</span>' : ch === 'К' ? 'Ќ' : ch === 'П' ? '<span class="pe">Н</span>' : esc(ch))).join('');

// ---------- 1. the logo, and (--pictures only) the lettering, drawn by Edge with the site's fonts ----------
const RENDER_PAGE = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/node_modules/@fontsource/silkscreen/400.css">
<link rel="stylesheet" href="/node_modules/@fontsource/pixelify-sans/700.css">
<link rel="stylesheet" href="/node_modules/@fontsource/dotgothic16/400.css">
<style>
/* as on the site: Cyrillic in the button face comes from Pixelify Sans (src/styles/site.css) */
@font-face{font-family:'Silkscreen';font-style:normal;font-weight:400;size-adjust:98%;src:url(/node_modules/@fontsource/pixelify-sans/files/pixelify-sans-cyrillic-500-normal.woff2) format('woff2');unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}
/* the Latin O that stands in for the button face's missing Cyrillic О: the same Pixelify Sans weight and size */
@font-face{font-family:'Pixelify Sans 500 Latin';font-style:normal;font-weight:400;size-adjust:98%;src:url(/node_modules/@fontsource/pixelify-sans/files/pixelify-sans-latin-500-normal.woff2) format('woff2')}
/* magenta behind the lettering: any of it in a picture means the box missed part of a pixel (checked below) */
html,body{margin:0;padding:0;background:#ff00ff}
#x{position:absolute;left:8px;top:8px;display:inline-block;white-space:nowrap;box-sizing:border-box}
.t{font:700 28px/1.25 'Pixelify Sans';letter-spacing:.03em;color:${C.title};background:${C.card};padding:2px 3px 3px 0}
.b{font:400 16px/1 Silkscreen;letter-spacing:.05em;color:${C.emberInk};background:${C.ember};padding:3px 1px}
.b .lo{font-family:'Pixelify Sans 500 Latin';line-height:0}
#x.hide .pe{color:transparent}
.bl{display:inline-block;width:0;height:0;vertical-align:baseline}
/* Japanese uses DotGothic16, as the site does, at its native 16px grid */
.t.ja{font:400 32px/1.25 'DotGothic16';letter-spacing:.02em}
.b.ja{font:400 16px/1 'DotGothic16';letter-spacing:.05em}
</style></head><body><span id="x"></span>
<script>
const load = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = u; });
const pixels = (i) => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data; };
// the letters of the text that the font doesn't have: each is measured with two different fallback fonts behind the
// font, and a letter the font has measures the same both times
window.lacking = (font, text) => {
  const g = document.createElement('canvas').getContext('2d'), out = [];
  for (const ch of new Set([...text].filter((c) => c.trim()))) {
    g.font = font + ', serif'; const a = g.measureText(ch).width;
    g.font = font + ', monospace'; const m = g.measureText(ch).width;
    if (a !== m) out.push(ch);
  }
  return out;
};
// where the browser put each hidden Н (a П to be), in device pixels from the box's top left, and the font it used
window.spots = (dpr) => {
  const x = document.getElementById('x'), r = x.getBoundingClientRect(), cs = getComputedStyle(x);
  const m = document.createElement('i'); m.className = 'bl'; x.prepend(m); const base = m.getBoundingClientRect().bottom; m.remove();
  return { font: cs.fontWeight + ' ' + (parseFloat(cs.fontSize) * dpr) + 'px ' + cs.fontFamily, color: cs.color, y: (base - r.top) * dpr,
    xs: [...x.querySelectorAll('.pe')].map((s) => (s.getBoundingClientRect().left - r.left) * dpr) };
};
// the font's Н drawn white on clear at the fractional offset fx, fy; unless plain, turned into a П: the crossbar
// rows become copies of a stems-only row, and Г's top bar (its rows, read through a column right of Г's stem) is
// laid across both stems
function makePe(font, fx, fy, plain) {
  const P = 8, mm = document.createElement('canvas').getContext('2d'); mm.font = font;
  const met = mm.measureText('Н'), asc = Math.ceil(met.fontBoundingBoxAscent);
  const w = Math.ceil(met.width * 2) + P * 2, h = asc + Math.ceil(met.fontBoundingBoxDescent) + P * 2;
  const draw = (ch) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.font = font; g.fillStyle = '#fff'; g.fillText(ch, P + fx, P + asc + fy); return g.getImageData(0, 0, w, h); };
  const N = draw('Н'); if (plain) return { img: N, P, asc };
  const G = draw('Г');
  const A = (d, x, y) => d.data[(y * w + x) * 4 + 3];
  const box = (d) => { let x0 = w, x1 = -1, y0 = h, y1 = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (A(d, x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { x0, x1, y0, y1 }; };
  const bn = box(N), bg = box(G), cx = Math.round((bn.x0 + bn.x1) / 2);
  let cb0 = -1, cb1 = -1; for (let y = bn.y0; y <= bn.y1; y++) if (A(N, cx, y)) { if (cb0 < 0) cb0 = y; cb1 = y; }
  if (cb0 <= bn.y0) throw new Error('no crossbar found in Н for ' + font);
  const ys = Math.floor((bn.y0 + cb0) / 2);
  const runs = []; for (let x = bn.x0; x <= bn.x1; x++) if (A(N, x, ys)) { const last = runs[runs.length - 1]; if (last && last[1] === x - 1) last[1] = x; else runs.push([x, x]); }
  if (runs.length !== 2) throw new Error('Н should show two stems above its crossbar, found ' + runs.length + ' for ' + font);
  const l0 = runs[0][0], r1 = runs[1][1], gc = Math.round(bg.x0 + (bg.x1 - bg.x0) * 0.8);
  const out = new ImageData(new Uint8ClampedArray(N.data), w, h);
  const set = (x, y, a) => { const i = (y * w + x) * 4; out.data[i] = out.data[i + 1] = out.data[i + 2] = 255; out.data[i + 3] = a; };
  for (let y = cb0; y <= cb1; y++) for (let x = bn.x0; x <= bn.x1; x++) set(x, y, A(N, x, ys));
  const edge = (x) => (x === l0 || x === r1 ? A(N, x, ys) / 255 : 1);
  for (let y = bg.y0; y <= bg.y1; y++) { const a = A(G, gc, y); if (a) for (let x = l0; x <= r1; x++) set(x, y, Math.max(out.data[(y * w + x) * 4 + 3], Math.round(a * edge(x)))); }
  return { img: out, P, asc };
}
// paints a П (or, with plain, an unchanged Н) at every spot of a screenshot; returns the new PNG as a data URL
window.paint = async (shot, s, plain) => {
  const im = await load(shot), c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  const g = c.getContext('2d'); g.drawImage(im, 0, 0);
  for (const x of s.xs) {
    const { img, P, asc } = makePe(s.font, x - Math.floor(x), s.y - Math.floor(s.y), plain);
    const t = document.createElement('canvas'); t.width = img.width; t.height = img.height; const tg = t.getContext('2d');
    tg.putImageData(img, 0, 0); tg.globalCompositeOperation = 'source-in'; tg.fillStyle = s.color; tg.fillRect(0, 0, t.width, t.height);
    g.drawImage(t, Math.floor(x) - P, Math.floor(s.y) - asc - P);
  }
  return c.toDataURL('image/png');
};
// how many pixels show the magenta page behind the lettering
window.leaks = async (shot) => {
  const d = pixels(await load(shot)); let n = 0;
  for (let k = 0; k < d.length; k += 4) if (d[k] - d[k + 1] > 60 && d[k + 2] - d[k + 1] > 60) n++;
  return n;
};
// the largest difference in any color channel between two same-size pictures
window.diff = async (a, b) => {
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  if (ia.width !== ib.width || ia.height !== ib.height) return 255;
  const da = pixels(ia), db = pixels(ib); let max = 0;
  for (let k = 0; k < da.length; k++) if (k % 4 !== 3) max = Math.max(max, Math.abs(da[k] - db[k]));
  return max;
};
</script></body></html>`;

const logo = logoForLightBackground(readFileSync(join(root, 'public', 'img', 'one-flame-logo.png')));
console.log(`logo: ${logo.painted} see-through pixels inside it painted night (${logo.pockets} of them in pockets), ${logo.softened} edge pixels softened; on night it matches the original within ${logo.worst} shades`);
for (const e of EMAILS) {
  mkdirSync(e.imagesDir, { recursive: true });
  writeFileSync(join(e.imagesDir, 'logo.png'), logo.png);
  e.sizes = { logo: { w: 436, h: 80 } }; // the 872x160 logo shown at half size, sharp on high-density screens
}

// ---------- the lettering as pictures (--pictures only) ----------
if (pictures) {
  const TYPES = { '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' };
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/render.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(RENDER_PAGE); }
    const file = normalize(join(root, path));
    if (!path.startsWith('/node_modules/@fontsource/') || !file.startsWith(root + sep) || !TYPES[extname(file)]) { res.writeHead(404); return res.end(); }
    try { const body = readFileSync(file); res.writeHead(200, { 'Content-Type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  sweep();
  mkdirSync(tmp, { recursive: true });
  // grey edge smoothing, not ClearType's colored fringes: these are pictures, seen on every kind of screen
  // port 9341: inside the 933x/934x range that sweep() cleans up after a crashed run
  const b = await launch({ port: 9341, profileRoot: tmp, args: ['--disable-lcd-text'] });
  const dataUrl = (png) => `data:image/png;base64,${png.toString('base64')}`;
  try {
    await b.size(900, 300, false, 2); // drawn at twice the size they are shown, for high-density screens
    await b.go(`${base}/render.html`, 200);
    // the check for missing letters must notice the П that Pixelify Sans lacks, or it proves nothing
    const selfTest = await b.ev(`(async () => { await document.fonts.load("700 28px 'Pixelify Sans'", 'НП'); return window.lacking("700 28px 'Pixelify Sans'", 'НП'); })()`);
    if (selfTest.join('') !== 'П') throw new Error(`the check for missing letters found ${JSON.stringify(selfTest)} in Pixelify Sans' НП, not just П`);
    for (const e of EMAILS) {
      for (const l of LANGS) {
        for (const [kind, cls, text] of [['title', 't', e.strings.title[l]], ['button', 'b', e.strings.button[l]]]) {
          const html = letteringHtml(text);
          const render = async (hide) => {
            const box = await b.ev(`(async () => {
              const x = document.getElementById('x');
              x.className = ${JSON.stringify(cls + (l === 'ja' ? ' ja' : ''))} + (${hide} ? ' hide' : '');
              x.innerHTML = ${JSON.stringify(html)};
              x.style.width = x.style.height = '';
              const faces = [x, ...x.querySelectorAll('.lo')].map((e) => { const cs = getComputedStyle(e); return cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily; });
              for (const f of faces) await document.fonts.load(f, x.textContent);
              await document.fonts.ready;
              // the stand-in letters (a Latin O, Ќ's plain К, an Н under a painted П) are checked against their own faces
              const plainText = [...x.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('');
              const lacks = window.lacking(faces[0], plainText);
              for (const s of x.querySelectorAll('.lo')) lacks.push(...window.lacking(faces[1], s.textContent));
              for (const s of x.querySelectorAll('.pe')) lacks.push(...window.lacking(faces[0], s.textContent));
              // round the box up to whole pixels, so its own background fills every pixel of the picture
              const r0 = x.getBoundingClientRect();
              x.style.width = Math.ceil(r0.width) + 'px'; x.style.height = Math.ceil(r0.height) + 'px';
              const r = x.getBoundingClientRect();
              return { x: r.left, y: r.top, w: Math.ceil(r.width), h: Math.ceil(r.height), lacks, missing: faces.filter((f) => !document.fonts.check(f, x.textContent)) };
            })()`);
            if (box.missing.length) throw new Error(`${e.folder} ${kind} ${l}: font ${box.missing.join(', ')} did not load`);
            if (box.lacks.length) throw new Error(`${e.folder} ${kind} ${l}: the font has no ${box.lacks.join(' ')}, so ${box.lacks.length > 1 ? 'they' : 'it'} would come from another font`);
            return { box, png: await b.shot({ x: box.x, y: box.y, width: box.w, height: box.h }) };
          };
          const { box, png: shown } = await render(false);
          let png = shown;
          if (html.includes('class="pe"')) {
            // the same lettering with each stand-in Н hidden; a П is painted into each gap. Check first that a plain Н
            // painted the same way lands where the browser drew its own: smoothing differs slightly between the two,
            // but even half a pixel out shows up well past the limit
            const { png: hidden } = await render(true);
            const spots = await b.ev('window.spots(2)');
            const plain = await b.ev(`window.paint(${JSON.stringify(dataUrl(hidden))}, ${JSON.stringify(spots)}, true)`);
            const off = await b.ev(`window.diff(${JSON.stringify(dataUrl(shown))}, ${JSON.stringify(plain)})`);
            if (off > 90) throw new Error(`${e.folder} ${kind} ${l}: a test Н painted where the browser drew one differs by ${off} (limit 90), so a painted П would sit in the wrong place`);
            const painted = await b.ev(`window.paint(${JSON.stringify(dataUrl(hidden))}, ${JSON.stringify(spots)}, false)`);
            png = Buffer.from(painted.split(',')[1], 'base64');
            console.log(`${e.folder} ${kind}-${l}: ${spots.xs.length} П painted in (test Н differed by ${off})`);
          }
          const leaked = await b.ev(`window.leaks(${JSON.stringify(dataUrl(png))})`);
          if (leaked) throw new Error(`${e.folder} ${kind} ${l}: ${leaked} pixels of the page behind the lettering got into the picture`);
          writeFileSync(join(e.imagesDir, `${kind}-${l}.png`), png);
          e.sizes[`${kind}-${l}`] = { w: box.w, h: box.h };
        }
      }
    }
  } finally {
    await b.close(); sweep(); server.close();
  }
} else {
  // the lettering is text: pictures of it left from a --pictures build go
  for (const e of EMAILS) for (const f of readdirSync(e.imagesDir)) if (/^(title|button)-[a-z-]+\.png$/.test(f)) rmSync(join(e.imagesDir, f));
}

// ---------- 2. the emails ----------
// one piece per language: Django tags for Buttondown, or a single language for a preview. The tags quote with ' because
// some sit inside HTML attributes, where a " would end the attribute early.
const chooser = (fixed) => (make) => {
  if (fixed) return make(fixed);
  return LANGS.slice(1).map((l, i) => `{% ${i ? 'elif' : 'if'} subscriber.metadata.lang == '${l}' %}${make(l)}`).join('') + `{% else %}${make('en')}{% endif %}`;
};

function email(e, fixed) {
  const s = e.strings;
  const pick = chooser(fixed);
  const img = (name, alt, extra = '') => {
    const { w, h } = e.sizes[name];
    return `<img src="__IMG_${name}__" width="${w}" height="${h}" alt="${esc(alt)}" style="display:block;border:0;outline:none;text-decoration:none;width:${w}px;max-width:100%;height:auto;${extra}">`;
  };
  // !important because Buttondown's standard layout sets every paragraph to its own size, spacing and color that way
  const p = (size, color, margin, text) => `<p style="margin:${margin} !important;font-family:${SANS};font-size:${size}px !important;line-height:${size >= 16 ? 1.6 : 1.55} !important;color:${color} !important;">${text}</p>`;
  // the title and the button: real text (see the top), or with --pictures the lettering's pictures, whose alt text
  // carries the same look for mail apps that hide pictures
  const titleLook = `font-family:${SANS};font-size:26px;font-weight:bold;color:${C.title};`;
  const buttonLook = `font-family:Arial,Helvetica,'Hiragino Kaku Gothic ProN','Hiragino Sans',Meiryo,sans-serif;font-size:15px;font-weight:bold;letter-spacing:.05em;color:${C.emberInk};`;
  const title = pictures
    ? pick((l) => img(`title-${l}`, s.title[l], titleLook))
    : `<h1 style="margin:0 !important;padding:0 !important;font-family:${SANS};font-size:26px !important;line-height:1.3 !important;font-weight:bold !important;color:${C.title} !important;">${pick((l) => esc(s.title[l]))}</h1>`;
  // the button's link color has !important because Buttondown's layout gives every link the newsletter's tint that way
  const button = (href) => pictures
    ? `<a href="${href}" style="display:block;padding:15px 22px;border-radius:9px;text-decoration:none;color:${C.emberInk};">${pick((l) => img(`button-${l}`, s.button[l], buttonLook))}</a>`
    : `<a href="${href}" style="display:block;padding:15px 22px;border-radius:9px;text-decoration:none !important;${buttonLook.replace(`color:${C.emberInk};`, `color:${C.emberInk} !important;`)}line-height:1.35;">${pick((l) => esc(s.button[l]))}</a>`;
  return `<!DOCTYPE html>
<html lang="${pick((l) => HTML_LANG[l] || l)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${pick((l) => esc(s.subject[l]))}</title>
<style>
:root{color-scheme:light;supported-color-schemes:light}
body{margin:0!important;padding:0!important;background:${C.page}}
@media (max-width:620px){.outer{padding:28px 12px 34px!important}.card{padding:26px 20px 24px!important}}
</style>
</head>
<body style="margin:0;padding:0;background:${C.page};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};">
<tr><td class="outer" align="center" style="padding:40px 16px 44px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;margin:0 auto;">
<tr><td align="center" style="padding:0 0 30px;">
<a href="${pick(site)}" style="text-decoration:none;">${img('logo', 'One Flame', `margin:0 auto;${titleLook}`)}</a>
</td></tr>
<tr><td class="card" bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.line};border-radius:12px;padding:32px 34px 28px;text-align:left;">
${title}
${p(16, C.ink, '16px 0 24px', pick((l) => esc(s.body[l])))}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
<tr><td bgcolor="${C.ember}" style="background:${C.ember};border-radius:9px;">
${button(e.href(pick))}
</td></tr>
</table>
${e.small(s, pick, p).join('\n')}
</td></tr>
<tr><td align="center" style="padding:26px 0 0;font-family:${SANS};font-size:13px;line-height:1.5;text-align:center;">
<a href="${pick(site)}" style="color:${C.link};text-decoration:none;">OneFlameGame.com</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;
}

for (const e of EMAILS) {
  const full = email(e, null);
  for (const v of e.variables) if (!full.includes(v)) throw new Error(`${e.folder} has no ${v}`);
  writeFileSync(join(e.dir, 'email.html'), full);
  // what goes inside Buttondown's standard layout (the Standard plan): the style block and everything in <body>
  const inner = full.slice(full.indexOf('>', full.indexOf('<body')) + 1, full.lastIndexOf('</body>')).trim();
  writeFileSync(join(e.dir, 'body.html'), `${full.match(/<style>[\s\S]*?<\/style>/)[0]}\n${inner}\n`);
  writeFileSync(join(e.dir, 'subject.txt'), chooser(null)((l) => e.strings.subject[l]));
  writeFileSync(join(e.dir, 'sizes.json'), JSON.stringify(e.sizes, null, 2) + '\n');
  console.log(`${e.folder}: email.html, body.html, subject.txt and ${Object.keys(e.sizes).length} images written`);

  if (previewDir) {
    const dir = join(previewDir, e.folder);
    mkdirSync(dir, { recursive: true });
    for (const l of LANGS) {
      let html = email(e, l).replace(/__IMG_([a-z-]+)__/g, (_, n) => pathToFileURL(join(e.imagesDir, `${n}.png`)).href);
      for (const v of e.variables) html = html.replaceAll(v, '#');
      writeFileSync(join(dir, `preview-${l}.html`), html);
    }
    console.log(`${e.folder}: previews written to ${dir}`);
  }
}
