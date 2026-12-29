import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  HSTS_VALUE,
  SECRET_REFERRER_POLICY,
  buildContentSecurityPolicy,
  extractInlineScripts,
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
});

test('inline script extraction skips external scripts and keeps inline bodies', () => {
  const html = `
    <script src="https://www.googletagmanager.com/gtag/js?id=G-TEST"></script>
    <script>window.ok = true;</script>
    <script type="application/ld+json">{"@type":"WebSite"}</script>
  `;
  assert.deepEqual(extractInlineScripts(html), [
    'window.ok = true;',
    '{"@type":"WebSite"}',
  ]);
});

test('CSP uses hashes for scripts and omits analytics hosts on secret pages', async () => {
  const html = '<script>window.ok = true;</script>';
  const hashes = await hashInlineScripts(html, async (script) => sha256Base64(script));
  const secretCsp = buildContentSecurityPolicy({ hashes, analytics: false });
  const homeCsp = buildContentSecurityPolicy({ hashes, analytics: true });

  assert.match(secretCsp, /script-src 'self' 'sha256-/);
  assert.doesNotMatch(secretCsp, /script-src[^;]*unsafe-inline/);
  assert.match(secretCsp, /frame-ancestors 'none'/);
  assert.doesNotMatch(secretCsp, /googletagmanager|google-analytics/);
  assert.match(homeCsp, /https:\/\/www\.googletagmanager\.com/);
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

  const homeRule = headers.split('\n/\n')[1]?.split('\n\n')[0] ?? '';
  const aboutRule = headers.split('\n/about/\n')[1]?.split('\n\n')[0] ?? '';
  assert.match(homeRule, /googletagmanager/);
  assert.match(aboutRule, /googletagmanager/);
  assert.match(headers, /\/\*\n(?:  .*\n)*  Content-Security-Policy: (?!.*googletagmanager)/);
});
