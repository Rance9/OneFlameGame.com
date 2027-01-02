// The One Flame download service, at https://download.oneflamegame.com/get.
//
// The download page's form is the only way in. It sends three values: the release, the version of the terms, and the
// ticked box. When all three are right, the service reads that release's ZIP from a private bucket, checks that it is
// exactly the approved file, hands it over and counts one download. Nothing else gives out a file: no address of a
// ZIP or a game, no GET, no link.
//
// A count is one data point in Workers Analytics Engine: the version, browser name, operating system, device type,
// country and which page of oneflamegame.com the form was on. It holds no IP address, no user-agent string, no cookie,
// no identifier of any kind, and nothing about the box. The service writes no logs.
import { RELEASES } from './releases.js';
import { LANGS, WORDS } from './words.js';

const SITE = 'https://oneflamegame.com';
const SITE_HOSTS = new Set(['oneflamegame.com', 'www.oneflamegame.com']);
const PAGES = new Set(['/download/', ...LANGS.filter((l) => l !== 'en').map((l) => `/${l}/download/`)]);
const FIELDS = ['release', 'terms', 'agree'];
const PLAIN = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' };

export const service = (releases) => ({
  async fetch(request, env, ctx) {
    try {
      return await answer(request, env, ctx, releases);
    } catch {
      return page(request, 'later', 503);
    }
  },
});
export default service(RELEASES);

async function answer(request, env, ctx, releases) {
  const url = new URL(request.url);
  if (url.pathname !== '/get' || url.search) return page(request, 'missing', 404);
  if (request.method !== 'POST') return page(request, 'missing', 405, { Allow: 'POST' });
  if (fromElsewhere(request)) return page(request, 'again', 403);

  const sent = await fields(request);
  if (!sent) return page(request, 'again', 400);
  if (sent.agree !== 'yes') return page(request, 'again', 400);
  const release = Object.hasOwn(releases, sent.release) ? releases[sent.release] : undefined;
  if (!release?.open) return page(request, 'later', 404);
  // the page was open since before the terms changed, or the form was changed
  if (sent.terms !== release.terms) return page(request, 'again', 409);

  const object = await env.RELEASES_BUCKET.get(`${release.zipSha256}.zip`);
  if (!object || object.size !== release.zipBytes) return page(request, 'later', 503);
  const zip = await object.arrayBuffer();
  if (zip.byteLength !== release.zipBytes || (await sha256(zip)) !== release.zipSha256) return page(request, 'later', 503);

  count(request, env, sent.release);
  return new Response(zip, {
    headers: {
      ...PLAIN,
      'Content-Type': 'application/zip',
      'Content-Length': String(release.zipBytes),
      'Content-Disposition': `attachment; filename="${release.zipName}"`,
    },
  });
}

/** True when the browser says the form was on some other website. Browsers that don't say are let through. */
function fromElsewhere(request) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== 'null') {
    try {
      const from = new URL(origin);
      if (from.protocol !== 'https:' || !SITE_HOSTS.has(from.hostname) || from.port) return true;
    } catch {
      return true;
    }
  }
  return request.headers.get('Sec-Fetch-Site') === 'cross-site';
}

/** The form's three values, each there exactly once and nothing else with them; otherwise null. */
async function fields(request) {
  if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(request.headers.get('Content-Type') || '')) return null;
  const body = await limited(request, 300);
  if (body === null) return null;
  const all = [...new URLSearchParams(body)];
  if (all.length !== FIELDS.length || FIELDS.some((name) => all.filter(([n]) => n === name).length !== 1)) return null;
  return Object.fromEntries(all);
}

/** The request's text, or null as soon as it is longer than this form can be. */
async function limited(request, most) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > most) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
}

const sha256 = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** The language of the page the form was on, or else the browser's own, for the few words the service ever says. */
function language(request) {
  const at = referringPath(request.headers.get('Referer'));
  const named = LANGS.find((l) => at === `/${l}/download/`);
  if (named) return named;
  if (at === '/download/') return 'en';
  for (const part of (request.headers.get('Accept-Language') || '').slice(0, 200).toLowerCase().split(',')) {
    const tag = part.split(';')[0].trim().split('-')[0];
    const lang = tag === 'pt' ? 'pt-br' : tag;
    if (LANGS.includes(lang)) return lang;
  }
  return 'en';
}

/** A short page saying what to do next, with the way back to the download page. */
function page(request, say, status, headers = {}) {
  const lang = language(request);
  const words = WORDS[lang];
  const back = `${SITE}${lang === 'en' ? '' : `/${lang}`}/download/`;
  const html = `<!DOCTYPE html>
<html lang="${words.html}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${words.title} - One Flame</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#05070d;color:#eef3fb;font:18px/1.6 system-ui,sans-serif}main{max-width:34em;padding:32px 24px}h1{font-size:26px;line-height:1.3;color:#f2e3a6;margin:0 0 12px}a{color:#f2e3a6;text-underline-offset:4px}a:focus-visible{outline:3px solid #f2e3a6;outline-offset:3px}</style></head>
<body><main><h1>${words.title}</h1><p role="alert">${words[say]}</p><p><a href="${back}">${words.back}</a></p></main></body></html>
`;
  return new Response(request.method === 'HEAD' ? null : html, {
    status,
    headers: { ...PLAIN, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", ...headers },
  });
}

/** Writes one data point for a download, unless the user agent says it's a bot, crawler or spider. */
function count(request, env, version) {
  const ua = request.headers.get('User-Agent') || '';
  if (/bot|crawler|spider/i.test(ua) || !env.DOWNLOADS) return;
  try {
    env.DOWNLOADS.writeDataPoint({
      indexes: [version],
      blobs: [
        version,
        browserName(ua),
        operatingSystem(ua),
        deviceType(ua, request.headers.get('Sec-CH-UA-Mobile')),
        request.cf?.country || 'unknown',
        referringPath(request.headers.get('Referer')),
      ],
      doubles: [1],
    });
  } catch {
    // Counting must never stop a download.
  }
}

function browserName(ua) {
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'Edge';
  if (/OPR\/|Opera/.test(ua)) return 'Opera';
  if (/SamsungBrowser\//.test(ua)) return 'Samsung Internet';
  if (/Firefox\/|FxiOS\//.test(ua)) return 'Firefox';
  if (/Chrome\/|CriOS\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua) && /Version\//.test(ua)) return 'Safari';
  return 'other';
}

function operatingSystem(ua) {
  if (/Windows NT|Windows Phone/.test(ua)) return 'Windows';
  if (/iPhone|iPad|iPod/.test(ua)) return 'iOS';
  if (/Android/.test(ua)) return 'Android';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Macintosh|Mac OS X/.test(ua)) return 'macOS';
  if (/Linux/.test(ua)) return 'Linux';
  return 'other';
}

function deviceType(ua, chMobile) {
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) return 'tablet';
  if (chMobile === '?1' || /iPhone|iPod|Mobile|Windows Phone/.test(ua)) return 'phone';
  return 'desktop';
}

/** The download page the form was on, "other" for anything else, or "none". No other address is ever kept. */
function referringPath(referer) {
  if (!referer) return 'none';
  try {
    const from = new URL(referer);
    return SITE_HOSTS.has(from.hostname) && PAGES.has(from.pathname) ? from.pathname : 'other';
  } catch {
    return 'other';
  }
}
