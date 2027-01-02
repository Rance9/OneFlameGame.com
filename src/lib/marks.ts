// The ™ sign: where it shows, and which trademark line a page's footer carries.
// It is always text of its own, hidden from screen readers, and never part of a name in the site's words, a link,
// a page title or a description: those keep the plain names.
import type { Lang } from '../i18n';

/** German and Russian pages never show the sign; their trademark line says it in words. */
export const showsMark = (lang: Lang) => lang !== 'de' && lang !== 'ru';

/**
 * The product names that begin with CCS, written plainly. Add a later one here. Wherever one of these shows, ™ follows
 * the CCS. The names without CCS (Console Composer, HOME Designer and so on) get no sign.
 */
export const CCS_PRODUCTS = [
  'CCS Console Workbench',
  'CCS Player',
  'CCS Player Maker',
  'CCS HOME',
  'CCS Nucleus',
  'CCS Mod',
  'CCS Mod for Hakchi',
  'CCS Cartworks',
];

// a whole name, never a piece of a longer word, an address or a file name; the longest name that fits wins
const whole = (names: string[]) =>
  new RegExp(`(?<![A-Za-z0-9_./@-])(?:${[...names].sort((a, b) => b.length - a.length).join('|')})(?![A-Za-z0-9_@-]|[./][A-Za-z0-9])`, 'g');
const CCS_NAMES = whole([...CCS_PRODUCTS, 'CCS']);
const STUDIO_NAMES = whole(['Classic Cart Studio', ...CCS_PRODUCTS, 'CCS']);

/** True when these visible words name Classic Cart Studio, one of its CCS products, or CCS itself. */
export const namesCCS = (...words: (string | null | undefined)[]) => words.some((text) => text != null && text.search(STUDIO_NAMES) >= 0);

/** The names already given their sign in a page's ordinary text, so each gets it only the first time. */
export type Seen = Set<string>;

/** Cuts a text where a ™ belongs: after the CCS of every name on a label, or of each name's first use in ordinary text. */
export function cutAtMarks(text: string, lang: Lang, seen?: Seen): string[] {
  const parts: string[] = [];
  let from = 0;
  if (showsMark(lang)) {
    for (const { 0: name, index } of text.matchAll(CCS_NAMES)) {
      if (seen?.has(name)) continue;
      seen?.add(name);
      parts.push(text.slice(from, index + 3));
      from = index + 3;
    }
  }
  return [...parts, text.slice(from)];
}

export const MARK_HTML = '<span aria-hidden="true">™</span>';

/** The words of a piece of HTML, without its tags: what a reader sees, not where its links lead. */
export const visibleText = (html: string) => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ');

/** A post's finished HTML with each CCS product name's sign added to its words. Tags, links and code stay as they are. */
export function markHtml(html: string, lang: Lang, seen: Seen): string {
  let code = 0;
  let heading = 0;
  return html
    .split(/(<[^>]*>)/)
    .map((piece) => {
      const tag = /^<(\/?)([a-z0-9]+)/i.exec(piece);
      if (tag) {
        const step = tag[1] ? -1 : 1;
        if (/^(code|pre|script|style)$/i.test(tag[2])) code += step;
        else if (/^h[1-6]$/i.test(tag[2])) heading += step;
        return piece;
      }
      return code > 0 ? piece : cutAtMarks(piece, lang, heading > 0 ? undefined : seen).join(MARK_HTML);
    })
    .join('');
}
