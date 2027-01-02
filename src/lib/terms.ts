// The One Flame license agreement. src/data/terms.json is its only source: the Terms pages, the two text files that
// travel with the game (TERMS.txt and NOTICE.txt) and the download page's notice all come from it, word for word.
import { createHash } from 'node:crypto';
import current from '../data/terms.json';
import sums from '../data/terms-versions.json';

export interface Terms {
  title: string;
  header: string[];
  sections: { number: string; head: string; paragraphs: string[]; items: { mark: string; text: string }[] }[];
  /** The short notice, line by line, as NOTICE.txt has it. */
  short: string[];
}

/**
 * Every version of the agreement that has gone out with a copy of the game, each at its own address, /terms/v<number>/.
 * A version never changes after that: src/data/terms-versions.json has the SHA-256 of its two text files, and every
 * build checks them. For new terms, keep this entry with its own data file and add one to both places.
 */
const VERSIONS: Record<number, Terms> = { 2: current };
const SUMS: Record<number, { termsSha256: string; noticeSha256: string }> = sums;

/** The version /terms/ shows. */
export const CURRENT_VERSION = 2;
export const TERMS_VERSIONS = Object.keys(VERSIONS).map(Number);

/** TERMS.txt: the whole agreement as plain text. */
export const termsText = (t: Terms) =>
  [
    `${t.title}\n${t.header.join('\n')}`,
    ...t.sections.map((s) =>
      [`${s.number}. ${s.head}`, ...s.paragraphs, ...(s.items.length ? [s.items.map((i) => `${i.mark}. ${i.text}`).join('\n')] : [])].join('\n\n'),
    ),
  ].join('\n\n') + '\n';

/** NOTICE.txt: the short notice as plain text. */
export const noticeText = (t: Terms) => [t.short.slice(0, 2).join('\n'), ...t.short.slice(2)].join('\n\n') + '\n';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

export function termsVersion(version: number): Terms {
  const terms = VERSIONS[version];
  const sum = SUMS[version];
  if (!terms || !sum) throw new Error(`There is no version ${version} of the terms.`);
  if (sha256(termsText(terms)) !== sum.termsSha256 || sha256(noticeText(terms)) !== sum.noticeSha256)
    throw new Error(`Version ${version} of the terms has changed. People may already have it with their copy of the game, so changed terms need a new version number.`);
  return terms;
}

/** The English address of one version. */
export const termsPath = (version: number) => `/terms/v${version}/`;

/** Cuts a line of the agreement at its web addresses, so they can be links. The words themselves stay as they are. */
export const withLinks = (text: string) =>
  text.split(/(https:\/\/[^\s<>"]*[^\s<>".,;:)])/).map((part, i) => ({ part, link: i % 2 === 1 }));
