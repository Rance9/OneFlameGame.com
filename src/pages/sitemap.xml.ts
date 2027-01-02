import type { APIRoute } from 'astro';
import { getNews, NEWS_PAGE_SIZE, isoDate } from '../lib/news';
import { TERMS_VERSIONS, termsPath } from '../lib/terms';
import { LANGUAGES, localize, type Lang } from '../i18n';

// Every page in every language, each with links to the same page in the other languages.
// The translated Terms and Privacy pages are left out: the English pages are the binding, canonical ones.
export const GET: APIRoute = async ({ site }) => {
  const base = site ?? new URL('https://oneflamegame.com');
  const items = await getNews('en');
  const newsPages = Math.max(1, Math.ceil(items.length / NEWS_PAGE_SIZE));
  const pages: { path: string; lastmod?: string; legal?: boolean }[] = [
    { path: '/' },
    ...Array.from({ length: newsPages }, (_, i) => ({ path: i === 0 ? '/news/' : `/news/${i + 1}/` })),
    ...items.map((item) => ({ path: `/news/${item.slug}/`, lastmod: isoDate(item.date) })),
    { path: '/rance9/' },
    { path: '/download/' },
    { path: '/terms/', legal: true },
    ...TERMS_VERSIONS.map((n) => ({ path: termsPath(n), legal: true })),
    { path: '/privacy/', legal: true },
  ];
  const href = (lang: Lang, path: string) => new URL(localize(lang, path), base).href.toLowerCase();
  const alternates = (path: string) =>
    [...LANGUAGES.map((l) => ({ hreflang: l.hreflang, url: href(l.folder, path) })), { hreflang: 'x-default', url: href('en', path) }]
      .map(({ hreflang, url }) => `<xhtml:link rel="alternate" hreflang="${hreflang}" href="${url}"/>`)
      .join('');
  const urls = pages
    .flatMap(({ path, lastmod, legal }) =>
      (legal ? LANGUAGES.filter((l) => l.folder === 'en') : LANGUAGES).map(
        (l) => `<url><loc>${href(l.folder, path)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}${legal ? '' : alternates(path)}</url>`,
      ),
    )
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
