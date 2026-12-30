import type { APIRoute } from 'astro';
import { getAllNews, isoDate, shortDate } from '../../lib/news';
import { LANGUAGES, tn } from '../../i18n';

// The published posts that are waiting to be mailed to the newsletter list ("Mail to the list" is on in the news
// manager), with their words in every language. newsletter/mail-news.mjs reads this from the live site after a
// deploy: when it names the deployed commit, the posts and their pages are live. Holds only what the pages show.
export const GET: APIRoute = async () => {
  const waiting = (await getAllNews('en')).filter((item) => item.entry.data.mail && !item.entry.data.draft);
  const byLang = await Promise.all(LANGUAGES.map(async ({ folder }) => ({ lang: folder, items: await getAllNews(folder) })));
  const posts = waiting.map(({ slug, date }) => ({
    slug,
    date: isoDate(date),
    langs: Object.fromEntries(
      byLang.map(({ lang, items }) => {
        const item = items.find((i) => i.slug === slug)!;
        const { title, summary } = item.entry.data;
        return [lang, { title, summary, date: shortDate(lang, date), note: item.inEnglish ? tn(lang, 'news.in_english') : null }];
      }),
    ),
  }));
  return new Response(JSON.stringify({ commit: process.env.GITHUB_SHA ?? null, posts }), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
};
