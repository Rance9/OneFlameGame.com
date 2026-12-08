// Writes src/styles/fonts-ja.css, the Japanese pages' lettering, from the installed @fontsource/dotgothic16:
// kana and kanji in Silkscreen and Pixelify Sans texts show in DotGothic16, and Japanese in Inter texts uses
// the computer's own Japanese fonts. Run it again after updating the font package: node scripts/fonts-ja.mjs
import { readFileSync, writeFileSync } from 'node:fs';

/** DotGothic16 drawn a little larger than the text around it, so kana and kanji stay clear at the site's small sizes. */
const SIZE_ADJUST = '115%';
// Each face carries the exact weight the site uses for that family, since browsers pick a family's faces by weight
// before they look at which letters each one covers.
const FAMILIES = [['Silkscreen', 400], ['Pixelify Sans', 500], ['Pixelify Sans', 700]];
/** Only the Japanese letters and punctuation: everything from the CJK radicals up. */
const FIRST = 0x2e80;

const source = readFileSync(new URL('../node_modules/@fontsource/dotgothic16/400.css', import.meta.url), 'utf8');
const faces = [...source.matchAll(/\/\* dotgothic16-\[(\d+)\]-400-normal \*\/\s*@font-face \{([^}]*)\}/g)];
if (faces.length === 0) throw new Error('No numbered DotGothic16 faces found in 400.css');

const keep = (range) =>
  range
    .split(',')
    .map((part) => part.trim())
    .filter((part) => {
      const [start, end] = part.replace(/^U\+/i, '').split('-');
      return parseInt(end ?? start, 16) >= FIRST && parseInt(start, 16) >= FIRST;
    })
    .join(',');

let css = `/* The Japanese pages' lettering. Made by scripts/fonts-ja.mjs from @fontsource/dotgothic16; don't edit by hand. */\n`;
let count = 0;
for (const [, , body] of faces) {
  const file = /url\(\.\/files\/(dotgothic16-\d+-400-normal)\.woff2\)/.exec(body)?.[1];
  const range = keep(/unicode-range:\s*([^;]+);/.exec(body)?.[1] ?? '');
  if (!file || !range) continue;
  for (const [family, weight] of FAMILIES) {
    css += `@font-face{font-family:'${family}';font-style:normal;font-display:swap;font-weight:${weight};size-adjust:${SIZE_ADJUST};src:url(../../node_modules/@fontsource/dotgothic16/files/${file}.woff2) format('woff2'),url(../../node_modules/@fontsource/dotgothic16/files/${file}.woff) format('woff');unicode-range:${range}}\n`;
  }
  count++;
}

// Japanese in Inter texts: the computer's own Japanese fonts, at each weight the site uses Inter. Nothing is downloaded for these.
const JAPANESE = 'U+2E80-2FDF,U+3000-30FF,U+3190-319F,U+31F0-31FF,U+3400-4DBF,U+4E00-9FFF,U+F900-FAFF,U+FF00-FFEF';
const local = (names) => names.map((name) => `local('${name}')`).join(',');
const REGULAR = ['Hiragino Sans W3', 'HiraginoSans-W3', 'Yu Gothic Regular', 'YuGothic-Regular', 'Meiryo', 'Noto Sans JP Regular', 'NotoSansJP-Regular'];
const BOLD = ['Hiragino Sans W6', 'HiraginoSans-W6', 'Yu Gothic Bold', 'YuGothic-Bold', 'Meiryo Bold', 'Meiryo-Bold', 'Noto Sans JP Bold', 'NotoSansJP-Bold'];
for (const [weight, names] of [[400, REGULAR], [500, REGULAR], [600, BOLD]]) {
  css += `@font-face{font-family:'Inter';font-style:normal;font-weight:${weight};src:${local(names)};unicode-range:${JAPANESE}}\n`;
}

writeFileSync(new URL('../src/styles/fonts-ja.css', import.meta.url), css);
console.log(`src/styles/fonts-ja.css: ${count} DotGothic16 pieces for ${FAMILIES.map(([f, w]) => `${f} ${w}`).join(', ')}, and Inter's Japanese`);
