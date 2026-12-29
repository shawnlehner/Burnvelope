import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  HSTS_VALUE,
  SECRET_REFERRER_POLICY,
  buildContentSecurityPolicy,
  extractInlineScripts,
  allowsCloudflareInsights,
  hashInlineScripts,
  isAnalyticsPagePath,
  isSecretPagePath,
} from '../src/lib/security-headers.mjs';

function sha256Base64(value) {
  return `sha256-${createHash('sha256').update(value, 'utf8').digest('base64')}`;
}

test('secret and analytics paths are classified correctly', () => {
  assert.equal(isSecretPagePath('/s/abc123'), true);
  assert.equal(isSecretPagePath('/about/'), false);
  assert.equal(isAnalyticsPagePath('/'), true);
  assert.equal(isAnalyticsPagePath('/about/'), true);
  assert.equal(isAnalyticsPagePath('/s/abc123'), false);
  assert.equal(allowsCloudflareInsights('/'), true);
  assert.equal(allowsCloudflareInsights('/about/'), true);
  assert.equal(allowsCloudflareInsights('/missing'), true);
  assert.equal(allowsCloudflareInsights('/s/abc123'), false);
});

test('inline script extraction skips external scripts and ld+json blocks', () => {
  const html = `
    <script src="https://www.googletagmanager.com/gtag/js?id=G-TEST"></script>
    <script>window.ok = true;</script>
    <script type="application/ld+json">{"@type":"WebSite"}</script>
  `;
  assert.deepEqual(extractInlineScripts(html), [
    'window.ok = true;',
  ]);
});

test('CSP uses hashes for scripts and omits analytics hosts on secret pages', async () => {
  const html = '<script>window.ok = true;</script>';
  const hashes = await hashInlineScripts(html, async (script) => sha256Base64(script));
  const secretCsp = buildContentSecurityPolicy({
    hashes,
    analytics: false,
    cloudflareInsights: false,
  });
  const homeCsp = buildContentSecurityPolicy({
    hashes,
    analytics: true,
    cloudflareInsights: true,
  });
  const notFoundCsp = buildContentSecurityPolicy({
    hashes,
    analytics: false,
    cloudflareInsights: true,
  });

  assert.match(secretCsp, /script-src 'self' 'sha256-/);
  assert.doesNotMatch(secretCsp, /script-src[^;]*unsafe-inline/);
  assert.match(secretCsp, /frame-ancestors 'none'/);
  assert.doesNotMatch(secretCsp, /googletagmanager|google-analytics|cloudflareinsights/);
  assert.doesNotMatch(secretCsp, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(secretCsp, /style-src 'self' 'unsafe-inline'/);
  assert.match(secretCsp, /font-src 'self'/);
  assert.match(secretCsp, /connect-src 'self'(;|$)/);
  assert.doesNotMatch(homeCsp, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(homeCsp, /https:\/\/www\.googletagmanager\.com/);
  assert.match(homeCsp, /https:\/\/static\.cloudflareinsights\.com/);
  assert.match(homeCsp, /https:\/\/cloudflareinsights\.com/);
  assert.match(notFoundCsp, /https:\/\/static\.cloudflareinsights\.com/);
  assert.match(notFoundCsp, /https:\/\/cloudflareinsights\.com/);
  assert.doesNotMatch(notFoundCsp, /googletagmanager|google-analytics/);
  assert.equal(HSTS_VALUE.includes('preload'), false);
  assert.equal(HSTS_VALUE.includes('includeSubDomains'), false);
  assert.equal(SECRET_REFERRER_POLICY, 'no-referrer');
});

test('built static pages ship matching CSP hashes in _headers', async () => {
  const headers = await readFile(new URL('../dist/_headers', import.meta.url), 'utf8');
  const home = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
  const about = await readFile(new URL('../dist/about/index.html', import.meta.url), 'utf8');

  assert.match(headers, /Strict-Transport-Security: max-age=15552000/);
  assert.doesNotMatch(headers, /includeSubDomains|preload/);
  assert.match(headers, /X-Content-Type-Options: nosniff/);
  assert.match(headers, /frame-ancestors 'none'/);

  for (const html of [home, about]) {
    const hashes = await hashInlineScripts(html, async (script) => sha256Base64(script));
    for (const hash of hashes) {
      assert.match(headers, new RegExp(hash.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
  }

  const blocks = Object.fromEntries(
    headers
      .trim()
      .split(/\n(?=\S)/)
      .map((block) => {
        const [path, ...lines] = block.split('\n');
        return [path, lines.join('\n')];
      })
  );
  const homeRule = blocks['/'] ?? '';
  const aboutRule = blocks['/about/'] ?? '';
  const defaultRule = blocks['/*'] ?? '';
  assert.match(homeRule, /googletagmanager/);
  assert.match(homeRule, /static\.cloudflareinsights\.com/);
  assert.match(homeRule, /cloudflareinsights\.com/);
  assert.match(aboutRule, /googletagmanager/);
  assert.match(aboutRule, /static\.cloudflareinsights\.com/);
  assert.match(defaultRule, /static\.cloudflareinsights\.com/);
  assert.match(defaultRule, /cloudflareinsights\.com/);
  assert.doesNotMatch(defaultRule, /googletagmanager|google-analytics/);
  assert.doesNotMatch(headers, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(headers, /\/_astro\/\*\n {2}! Cache-Control\n {2}Cache-Control: public, max-age=31536000, immutable/);
  assert.match(headers, /https:\/\/:project\.pages\.dev\/\*\n {2}X-Robots-Tag: noindex/);
  assert.match(headers, /https:\/\/:version\.:project\.pages\.dev\/\*\n {2}X-Robots-Tag: noindex/);
  assert.doesNotMatch(defaultRule, /X-Robots-Tag/);
  assert.doesNotMatch(homeRule, /Cache-Control/);
});
