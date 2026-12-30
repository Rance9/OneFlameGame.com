import { getCollection, type CollectionEntry } from 'astro:content';
import { localize, newsDate, type Lang } from '../i18n';

export type Post = CollectionEntry<'news'>;

/**
 * A post as one language shows it. Each post lives in src/content/news/<language>/<slug>.md. The English file decides
 * that the post exists, its date, its cover and whether it is a draft; a language without its own file shows the
 * English post, marked as English.
 */
export interface NewsItem {
  slug: string;
  /** The file this language shows: its own, or the English one. */
  entry: Post;
  /** True when this language has no file of its own and shows the English post. */
  inEnglish: boolean;
  date: Date;
  cover: string;
  unlisted: boolean;
}

// a post saved straight in src/content/news/, outside any language's folder, is English
const split = (post: Post) => {
  const [first, ...rest] = post.id.split('/');
  return rest.length ? { lang: first, slug: rest.join('/') } : { lang: 'en', slug: first };
};

/** Every listed post in this language, newest first. Drafts show only on the development server. */
export const getNews = async (lang: Lang) => (await getAllNews(lang)).filter((item) => !item.unlisted);

/** Posts on each page of the News list: three rows of three on a wide screen. */
export const NEWS_PAGE_SIZE = 9;

/** The same with the unlisted posts, which have a page but are left out of every list and the sitemap. */
export async function getAllNews(lang: Lang): Promise<NewsItem[]> {
  const all = await getCollection('news');
  const english = all.filter((post) => split(post).lang === 'en' && (import.meta.env.DEV || !post.data.draft));
  const own = new Map(all.filter((post) => split(post).lang === lang).map((post) => [split(post).slug, post]));
  return english
    .map((en) => {
      const slug = split(en).slug;
      const mine = lang === 'en' ? en : own.get(slug);
      return { slug, entry: mine ?? en, inEnglish: !mine, date: en.data.date, cover: en.data.cover, unlisted: en.data.unlisted };
    })
    .sort((a, b) => b.date.valueOf() - a.date.valueOf() || a.slug.localeCompare(b.slug));
}

/** The date as the language writes it: NOV 26, 2026 in English. */
export const shortDate = (lang: Lang, d: Date) => newsDate(lang, d);

/** 2026-11-21 */
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export const postUrl = (lang: Lang, item: NewsItem) => localize(lang, `/news/${item.slug}/`);

const SITE_HOSTS = new Set(['oneflamegame.com', 'www.oneflamegame.com']);

/** Makes links to other websites open in a new tab; links within OneFlameGame.com stay in the same tab. */
export function externalLinksInNewTab(html: string): string {
  return html.replace(/<a\b([^>]*)>/gi, (tag, attrs: string) => {
    const href = /\bhref\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '';
    let host = '';
    try {
      if (/^https?:\/\//i.test(href)) host = new URL(href).hostname.toLowerCase();
    } catch {
      return tag;
    }
    if (!host || SITE_HOSTS.has(host)) return tag;
    let out = attrs.replace(/\s*\btarget\s*=\s*"[^"]*"/i, '');
    const rel = /\brel\s*=\s*"([^"]*)"/i.exec(out);
    if (rel) {
      const words = new Set(rel[1].split(/\s+/).filter(Boolean));
      words.add('noopener');
      out = out.replace(rel[0], `rel="${[...words].join(' ')}"`);
    } else {
      out += ' rel="noopener"';
    }
    return `<a${out} target="_blank">`;
  });
}

/** Every post that has a page, with its neighbors among the listed posts; an unlisted post has none. */
export async function getNewsPages(lang: Lang) {
  const all = await getAllNews(lang);
  const listed = all.filter((item) => !item.unlisted);
  return all.map((item) => {
    const i = listed.indexOf(item);
    return { item, newer: i < 0 ? undefined : listed[i - 1], older: i < 0 ? undefined : listed[i + 1] };
  });
}
