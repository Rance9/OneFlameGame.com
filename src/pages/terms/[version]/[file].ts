import type { APIRoute, GetStaticPaths } from 'astro';
import { noticeText, TERMS_VERSIONS, termsText, termsVersion } from '../../../lib/terms';

// TERMS.txt and NOTICE.txt, the two files that go with every copy of the game, beside the version's own page
export const getStaticPaths = (() =>
  TERMS_VERSIONS.flatMap((n) => [
    { params: { version: `v${n}`, file: 'TERMS.txt' }, props: { text: termsText(termsVersion(n)) } },
    { params: { version: `v${n}`, file: 'NOTICE.txt' }, props: { text: noticeText(termsVersion(n)) } },
  ])) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) => new Response(props.text as string, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
