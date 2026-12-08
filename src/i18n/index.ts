// The site's words in eight languages, from site-text.json, and the addresses that go with them.
// English pages keep their addresses; every other language has the same pages under its own folder.
import text from './site-text.json';

export type Lang = 'en' | 'es' | 'fr' | 'de' | 'it' | 'pt-br' | 'ru' | 'ja';
export type Key = keyof typeof text.strings;

export interface Language {
  folder: Lang;
  hreflang: string;
  htmlLang: string;
  ogLocale: string;
  code: string;
  name: string;
}

/** All eight, in the order the language list shows them. */
export const LANGUAGES = text.languages as Language[];
/** The seven that live under a folder of their own. */
export const FOLDERS = LANGUAGES.map((l) => l.folder).filter((f) => f !== 'en');

export const language = (lang: Lang): Language => LANGUAGES.find((l) => l.folder === lang)!;

/** The line for this key in this language, or null where the language doesn't show it. */
export function tn(lang: Lang, key: Key, vars: Record<string, string | number> = {}): string | null {
  const entry = text.strings[key] as Record<string, string | null> | undefined;
  if (!entry || !(lang in entry)) throw new Error(`site-text.json has no "${key}" for ${lang}`);
  const value = entry[lang];
  if (value === null) return null;
  return value.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? String(vars[name]) : all));
}

/** The line for this key in this language; it must be shown in every language. */
export function t(lang: Lang, key: Key, vars: Record<string, string | number> = {}): string {
  const value = tn(lang, key, vars);
  if (value === null) throw new Error(`site-text.json: "${key}" is null for ${lang}`);
  return value;
}

/** The folder in front of every address: nothing for English, /es for Spanish and so on. */
export const prefix = (lang: Lang) => (lang === 'en' ? '' : `/${lang}`);

/** The same page in another language. `path` is the English address, for example /news/. */
export const localize = (lang: Lang, path: string) => `${prefix(lang)}${path}`;

/** A news date in the language's own short form, for example NOV 26, 2026 or 26 NOV. 2026. */
export function newsDate(lang: Lang, d: Date): string {
  const { months, pattern } = text.dates[lang] as { months: string[] | null; pattern: string };
  const values: Record<string, string> = {
    MON: months ? months[d.getUTCMonth()] : '',
    d: String(d.getUTCDate()),
    m: String(d.getUTCMonth() + 1),
    yyyy: String(d.getUTCFullYear()),
  };
  return pattern.replace(/\{(\w+)\}/g, (all, name: string) => values[name] ?? all);
}

interface Badge {
  src: string;
  /** The badge's own wording. */
  alt: string;
  /** For Apple's translated badges: their width over their height, from the SVG, so each keeps the English badge's height. */
  ratio?: number;
}

const ENGLISH_BADGES = {
  apple: { src: '/img/appstore-badge-black.svg', alt: 'Download on the App Store' },
  google: { src: '/img/googleplay-badge.png', alt: 'Get it on Google Play' },
};

/** The store badges: each company's own badge in each language, used exactly as supplied. */
export const BADGES: Record<Lang, { apple: Badge; google: Badge }> = {
  en: ENGLISH_BADGES, es: ENGLISH_BADGES, fr: ENGLISH_BADGES, de: ENGLISH_BADGES, it: ENGLISH_BADGES, 'pt-br': ENGLISH_BADGES, ru: ENGLISH_BADGES, ja: ENGLISH_BADGES,
};
