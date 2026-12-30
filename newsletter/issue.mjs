// Makes the email for a news post: the logo, then a white box with the post's date, title and summary, a button to the
// full post on the site and a link to unsubscribe. One email holds all eight languages; Buttondown shows each
// subscriber theirs (subscriber.metadata.lang, set by the newsletter gate) and everyone else English. A language the
// post hasn't been translated into gets the English title and summary with the site's "in English" note.
// The email is text, with the logo as its only picture, for the reasons at the top of build.mjs.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGS, C, SANS, TITLE_LOOK, site, news, esc, linked, chooser, p, h1, button } from './look.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const strings = JSON.parse(readFileSync(join(here, 'news-email', 'strings.json'), 'utf8'));
for (const [key, byLang] of Object.entries(strings)) for (const l of LANGS) if (!byLang?.[l]) throw new Error(`news-email strings: ${key} has no ${l}`);
export const LOGO = 'https://oneflamegame.com/email/welcome-email/logo.png';

// Buttondown reads {{ }}, {% %} and {# #} as template tags. In the email's text a brace can be written as a character
// code, so a post may contain them; a subject is plain text and has no such way out.
const text = (s) => esc(s).replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
const plain = (s) => {
  if (/\{[{%#]/.test(s)) throw new Error('the title has {{, {% or {# in it, which an email subject can\'t carry');
  return s.replace(/\s+/g, ' ').trim();
};

// Buttondown's standard layout puts its own icon, heading, date, "Did someone forward you this?" line, box, English
// unsubscribe line and website icon around an email. This email brings its own, so they are hidden or cleared here,
// and only here: an email written in Buttondown itself still gets them. "Powered by Buttondown" stays.
// Buttondown copies these rules into the elements, and Gmail keeps only the copies. Buttondown sets the box's border as
// three separate properties, so it's cleared the same way: a plain "border:0" is copied in ahead of them and loses.
const STYLE = `<style>
.newsletter-icon,.newsletter-masthead,.email-preamble,.social-links,.email-actions--unsubscribe{display:none!important}
.email-body{padding:0!important}
.email-container{background-color:${C.page}!important;border-width:0!important;border-style:none!important;padding:0 16px!important}
@media (max-width:620px){.nl-card{padding:26px 20px 24px!important}.nl-top{padding:28px 0 26px!important}.email-container{padding:0 12px!important}}
</style>`;

/**
 * @param {{ slug: string, langs: Record<string, { title: string, summary: string, date: string, note?: string | null }> }} post
 *   every language's words, as the site shows them (src/pages/news/mailing.json.ts)
 * @param {string | null} fixed one language, for a preview; null for Buttondown
 */
export function issue(post, fixed = null) {
  for (const l of LANGS) if (!post.langs?.[l]?.title || !post.langs[l].summary) throw new Error(`the post has no title or summary for ${l}`);
  const pick = chooser(fixed);
  const of = (l) => post.langs[l];
  const note = pick((l) => (of(l).note ? p(14, C.dim, '0 0 16px', text(of(l).note)) : ''));
  // <!-- fancy --> tells Buttondown the body is HTML, not Markdown
  const body = `<!-- buttondown-editor-mode: fancy -->${STYLE}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;margin:0 auto;">
<tr><td class="nl-top" align="center" style="padding:40px 0 30px;">
<a href="${pick(site)}" style="text-decoration:none;"><img src="${LOGO}" width="436" height="80" alt="One Flame" style="display:block;border:0;outline:none;text-decoration:none;width:436px;max-width:100%;height:auto;margin:0 auto;${TITLE_LOOK}"></a>
</td></tr>
<tr><td class="nl-card" bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.line};border-radius:12px;padding:32px 34px 28px;text-align:left;">
${p(13, C.dim, '0 0 8px', pick((l) => text(of(l).date)))}
${h1(pick((l) => text(of(l).title)))}
${p(16, C.ink, '16px 0 24px', pick((l) => text(of(l).summary)))}
${note}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
<tr><td bgcolor="${C.ember}" style="background:${C.ember};border-radius:9px;">
${button(pick((l) => `${news(l)}${post.slug}/`), pick((l) => esc(strings.button[l])))}
</td></tr>
</table>
${p(14, C.dim, '24px 0 0', pick((l) => linked(strings.why[l], '{{ unsubscribe_url }}')))}
</td></tr>
<tr><td align="center" style="padding:26px 0 0;font-family:${SANS};font-size:13px;line-height:1.5;text-align:center;">
<a href="${pick(site)}" style="color:${C.link};text-decoration:none;">OneFlameGame.com</a>
</td></tr>
</table>
`
    // Buttondown's layout gives every link its own near-black, unless the link insists
    .replaceAll(`color:${C.link};`, `color:${C.link} !important;`);
  return { subject: pick((l) => plain(of(l).title)), body };
}
