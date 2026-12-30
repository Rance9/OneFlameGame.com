import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const news = defineCollection({
  loader: glob({ base: './src/content/news', pattern: '**/*.md' }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    /** One or two sentences for the cards on the main page and the News page. */
    summary: z.string(),
    /** Site path of the cover picture, for example /news/picture.png. */
    cover: z.string(),
    coverAlt: z.string(),
    coverCaption: z.string().optional(),
    draft: z.boolean().default(false),
    /** Has its page, for the newsletter to link to, but is listed nowhere on the site. English file only. */
    unlisted: z.boolean().default(false),
    /** Waiting to be mailed to the newsletter list. English file only; newsletter/mail-news.mjs switches it off again. */
    mail: z.boolean().default(false),
    /** What came of mailing it, for the news manager: "Mailed Dec 29, 2026" or "Not sent: ...". Written by mail-news.mjs. */
    mailed: z.string().optional(),
  }),
});

export const collections = { news };
