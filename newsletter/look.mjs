// What every One Flame email shares: the languages, the colors and font, and the pieces of markup build.mjs (the
// sign-up emails) and issue.mjs (a news post as an email) both use.

export const LANGS = ['en', 'es', 'fr', 'de', 'it', 'pt-br', 'ru', 'ja'];
export const HTML_LANG = { 'pt-br': 'pt-BR' };

// A light email, matching the light layout Buttondown puts around it (its page is #fafafa), with the site's own
// colors where they fit: the button's ember and ink, and the site's deep navy card color (src/styles/site.css) for
// the title. The link color is a darker ember that stays readable on light gray.
export const C = { page: '#fafafa', card: '#ffffff', line: '#e4e7ec', title: '#0f1626', ink: '#1f2733', dim: '#5c6677', link: '#a85300', ember: '#f08a24', emberInk: '#1a0f02' };
export const SANS = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,'Hiragino Kaku Gothic ProN','Hiragino Sans',Meiryo,sans-serif";
export const TITLE_LOOK = `font-family:${SANS};font-size:26px;font-weight:bold;color:${C.title};`;
export const BUTTON_LOOK = `font-family:Arial,Helvetica,'Hiragino Kaku Gothic ProN','Hiragino Sans',Meiryo,sans-serif;font-size:15px;font-weight:bold;letter-spacing:.05em;color:${C.emberInk};`;

export const site = (l) => (l === 'en' ? 'https://oneflamegame.com/' : `https://oneflamegame.com/${l}/`);
export const news = (l) => `${site(l)}news/`;
export const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// a line whose [bracketed words] become a link
export const linked = (text, href) => {
  const html = esc(text).replace(/\[([^\]]+)\]/, `<a href="${href}" style="color:${C.link};text-decoration:underline;">$1</a>`);
  if (!html.includes('<a ')) throw new Error(`no [link words] in: ${text}`);
  return html;
};

// one piece per language: Django tags for Buttondown, or a single language for a preview. The tags quote with ' because
// some sit inside HTML attributes, where a " would end the attribute early.
export const chooser = (fixed) => (make) => {
  if (fixed) return make(fixed);
  return LANGS.slice(1).map((l, i) => `{% ${i ? 'elif' : 'if'} subscriber.metadata.lang == '${l}' %}${make(l)}`).join('') + `{% else %}${make('en')}{% endif %}`;
};

// !important because Buttondown's standard layout sets every paragraph to its own size, spacing and color that way
export const p = (size, color, margin, text) => `<p style="margin:${margin} !important;font-family:${SANS};font-size:${size}px !important;line-height:${size >= 16 ? 1.6 : 1.55} !important;color:${color} !important;">${text}</p>`;
export const h1 = (text) => `<h1 style="margin:0 !important;padding:0 !important;font-family:${SANS};font-size:26px !important;line-height:1.3 !important;font-weight:bold !important;color:${C.title} !important;">${text}</h1>`;
// the link color has !important because Buttondown's layout gives every link the newsletter's tint that way
export const button = (href, text) => `<a href="${href}" style="display:block;padding:15px 22px;border-radius:9px;text-decoration:none !important;${BUTTON_LOOK.replace(`color:${C.emberInk};`, `color:${C.emberInk} !important;`)}line-height:1.35;">${text}</a>`;
