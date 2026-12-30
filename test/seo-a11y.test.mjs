import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  buildContentSecurityPolicy,
  isPagesDevHost,
  robotsTagForHost,
} from '../src/lib/security-headers.mjs';

test('CSP no longer allows Google Fonts hosts', () => {
  const csp = buildContentSecurityPolicy({
    hashes: ['sha256-test'],
    analytics: true,
    cloudflareInsights: true,
  });
  assert.doesNotMatch(csp, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(csp, /font-src 'self'/);
  assert.match(csp, /style-src 'self' 'unsafe-inline'/);
});

test('X-Robots-Tag is noindex only on pages.dev hosts', () => {
  assert.equal(isPagesDevHost('burnvelope.pages.dev'), true);
  assert.equal(isPagesDevHost('abc123.burnvelope.pages.dev'), true);
  assert.equal(isPagesDevHost('www.burnvelope.com'), false);
  assert.equal(isPagesDevHost('burnvelope.com'), false);
  assert.equal(isPagesDevHost('127.0.0.1'), false);
  assert.equal(robotsTagForHost('www.burnvelope.com'), null);
  assert.equal(robotsTagForHost('burnvelope.com'), null);
  assert.equal(robotsTagForHost('burnvelope.pages.dev'), 'noindex');
  assert.equal(robotsTagForHost('preview.burnvelope.pages.dev'), 'noindex');
});

test('built pages self-host fonts and keep production host indexable', async () => {
  const home = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
  const about = await readFile(new URL('../dist/about/index.html', import.meta.url), 'utf8');
  const notFound = await readFile(new URL('../dist/404.html', import.meta.url), 'utf8');
  const headers = await readFile(new URL('../dist/_headers', import.meta.url), 'utf8');
  const sitemap = await readFile(new URL('../dist/sitemap-0.xml', import.meta.url), 'utf8');

  for (const html of [home, about, notFound]) {
    assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
    assert.doesNotMatch(html, /rel="preload"[^>]+as="font"/);
    assert.match(html, /href="#main-content"/);
    assert.match(html, /id="main-content"/);
    assert.match(html, /favicon-512x512\.png/);
  }

  assert.match(about, /tabindex="0"/);
  assert.match(about, /aria-label="Example secret link"/);
  assert.match(home, /<a class="skip-link" href="#main-content"/);
  assert.doesNotMatch(home, /id="skip-to-content"/);
  assert.match(sitemap, /<lastmod>2026-12-29<\/lastmod>/);
  assert.match(headers, /Cache-Control: public, max-age=31536000, immutable/);
  assert.doesNotMatch(
    headers.split('https://:project.pages.dev')[0],
    /X-Robots-Tag/
  );
});
