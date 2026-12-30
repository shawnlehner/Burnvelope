/**
 * Shared browser security headers for static `_headers` output and SSR responses.
 * Script policy uses SHA-256 hashes of inline scripts. Style policy keeps
 * 'unsafe-inline' because Astro emits scoped <style> blocks and style attributes.
 */

export const HSTS_VALUE = 'max-age=15552000';
export const NOSNIFF_VALUE = 'nosniff';
export const DEFAULT_REFERRER_POLICY = 'strict-origin-when-cross-origin';
export const SECRET_REFERRER_POLICY = 'no-referrer';

const ANALYTICS_SCRIPT_HOSTS = [
  'https://www.googletagmanager.com',
  'https://static.cloudflareinsights.com',
];
const ANALYTICS_CONNECT_HOSTS = [
  'https://www.google-analytics.com',
  'https://*.google-analytics.com',
  'https://*.analytics.google.com',
  'https://www.googletagmanager.com',
  'https://cloudflareinsights.com',
];
const ANALYTICS_IMG_HOSTS = [
  'https://www.google-analytics.com',
  'https://*.google-analytics.com',
  'https://www.googletagmanager.com',
];
const CLOUDFLARE_INSIGHTS_SCRIPT_HOST = 'https://static.cloudflareinsights.com';
const CLOUDFLARE_INSIGHTS_CONNECT_HOST = 'https://cloudflareinsights.com';

const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

export function isSecretPagePath(pathname) {
  return pathname === '/s' || pathname.startsWith('/s/');
}

export function isPagesDevHost(hostname) {
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  return host === 'pages.dev' || host.endsWith('.pages.dev');
}

export function robotsTagForHost(hostname) {
  return isPagesDevHost(hostname) ? 'noindex' : null;
}

export function isAnalyticsPagePath(pathname) {
  return pathname === '/' || pathname === '/index.html' || pathname === '/about' || pathname === '/about/' || pathname === '/about/index.html';
}

export function allowsCloudflareInsights(pathname) {
  return !isSecretPagePath(pathname);
}

function scriptType(attrs) {
  const match = attrs.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  return (match?.[1] || match?.[2] || match?.[3] || '').trim().toLowerCase();
}

export function extractInlineScripts(html) {
  const scripts = [];
  SCRIPT_TAG_RE.lastIndex = 0;
  let match;
  while ((match = SCRIPT_TAG_RE.exec(html)) !== null) {
    const attrs = match[1] || '';
    if (/\bsrc\s*=/.test(attrs)) {
      continue;
    }
    if (scriptType(attrs) === 'application/ld+json') {
      continue;
    }
    scripts.push(match[2] ?? '');
  }
  return scripts;
}

export async function hashInlineScripts(html, digest) {
  const hashes = [];
  const seen = new Set();
  for (const script of extractInlineScripts(html)) {
    const hash = await digest(script);
    if (!seen.has(hash)) {
      seen.add(hash);
      hashes.push(hash);
    }
  }
  return hashes;
}

export function buildContentSecurityPolicy({ hashes, analytics, cloudflareInsights = analytics }) {
  const scriptSrc = ["'self'", ...hashes.map((hash) => `'${hash}'`)];
  const connectSrc = ["'self'"];
  const imgSrc = ["'self'", 'data:'];

  if (analytics) {
    scriptSrc.push(...ANALYTICS_SCRIPT_HOSTS);
    connectSrc.push(...ANALYTICS_CONNECT_HOSTS);
    imgSrc.push(...ANALYTICS_IMG_HOSTS);
  } else if (cloudflareInsights) {
    scriptSrc.push(CLOUDFLARE_INSIGHTS_SCRIPT_HOST);
    connectSrc.push(CLOUDFLARE_INSIGHTS_CONNECT_HOST);
  }

  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    `img-src ${imgSrc.join(' ')}`,
    `connect-src ${connectSrc.join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function securityHeaderMap({ pathname, csp }) {
  const headers = {
    'Strict-Transport-Security': HSTS_VALUE,
    'X-Content-Type-Options': NOSNIFF_VALUE,
    'Referrer-Policy': isSecretPagePath(pathname) ? SECRET_REFERRER_POLICY : DEFAULT_REFERRER_POLICY,
  };
  if (csp) {
    headers['Content-Security-Policy'] = csp;
  }
  return headers;
}

export function applySecurityHeaders(response, headers) {
  const next = new Response(response.body, response);
  for (const [name, value] of Object.entries(headers)) {
    next.headers.set(name, value);
  }
  return next;
}
