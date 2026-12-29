#!/usr/bin/env node
/**
 * Write dist/_headers after the Astro build.
 * Pages applies _headers to static assets and prerendered HTML.
 * SSR routes still set the same headers in src/middleware.ts.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  DEFAULT_REFERRER_POLICY,
  HSTS_VALUE,
  NOSNIFF_VALUE,
  buildContentSecurityPolicy,
  hashInlineScripts,
  isAnalyticsPagePath,
} from '../src/lib/security-headers.mjs';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');
const MAX_HEADER_LINE = 2000;

function sha256Base64(value) {
  return `sha256-${createHash('sha256').update(value, 'utf8').digest('base64')}`;
}

function collectHtmlFiles(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === '_worker.js' || entry === '_astro') {
        continue;
      }
      collectHtmlFiles(full, files);
      continue;
    }
    if (entry.endsWith('.html')) {
      files.push(full);
    }
  }
  return files;
}

function pathsForHtmlFile(file) {
  const rel = `/${relative(dist, file).replaceAll('\\', '/')}`;
  if (rel === '/index.html') {
    return ['/', '/index.html'];
  }
  if (rel.endsWith('/index.html')) {
    const dir = rel.slice(0, -'index.html'.length);
    return [dir.slice(0, -1) || '/', dir, rel];
  }
  return [rel, rel.replace(/\.html$/, '')];
}

function headerBlock(path, lines) {
  return `${path}\n${lines.map((line) => `  ${line}`).join('\n')}\n`;
}

function assertHeaderLength(line) {
  if (line.length > MAX_HEADER_LINE) {
    throw new Error(`Header line exceeds ${MAX_HEADER_LINE} characters: ${line.slice(0, 80)}...`);
  }
}

const htmlFiles = collectHtmlFiles(dist);
if (htmlFiles.length === 0) {
  throw new Error('No HTML files found in dist/. Run astro build first.');
}

const pages = [];
const allHashes = [];
const seenHashes = new Set();

for (const file of htmlFiles) {
  const html = readFileSync(file, 'utf8');
  const hashes = await hashInlineScripts(html, async (script) => sha256Base64(script));
  for (const hash of hashes) {
    if (!seenHashes.has(hash)) {
      seenHashes.add(hash);
      allHashes.push(hash);
    }
  }
  pages.push({ file, hashes, paths: pathsForHtmlFile(file) });
}

const defaultCsp = buildContentSecurityPolicy({
  hashes: allHashes,
  analytics: false,
  cloudflareInsights: true,
});
assertHeaderLength(`Content-Security-Policy: ${defaultCsp}`);

const blocks = [
  headerBlock('/*', [
    `Strict-Transport-Security: ${HSTS_VALUE}`,
    `X-Content-Type-Options: ${NOSNIFF_VALUE}`,
    `Referrer-Policy: ${DEFAULT_REFERRER_POLICY}`,
    `Content-Security-Policy: ${defaultCsp}`,
  ]),
  headerBlock('/_astro/*', [
    '! Cache-Control',
    'Cache-Control: public, max-age=31536000, immutable',
  ]),
  headerBlock('https://:project.pages.dev/*', ['X-Robots-Tag: noindex']),
  headerBlock('https://:version.:project.pages.dev/*', ['X-Robots-Tag: noindex']),
];

const writtenPaths = new Set(['/*']);

for (const page of pages) {
  const analytics = page.paths.some((path) => isAnalyticsPagePath(path));
  if (!analytics) {
    continue;
  }
  const csp = buildContentSecurityPolicy({
    hashes: page.hashes,
    analytics: true,
    cloudflareInsights: true,
  });
  assertHeaderLength(`Content-Security-Policy: ${csp}`);
  for (const path of page.paths) {
    if (writtenPaths.has(path)) {
      continue;
    }
    writtenPaths.add(path);
    blocks.push(
      headerBlock(path, [
        '! Content-Security-Policy',
        `Content-Security-Policy: ${csp}`,
      ])
    );
  }
}

writeFileSync(resolve(dist, '_headers'), `${blocks.join('\n')}\n`);
console.log(`Wrote dist/_headers for ${htmlFiles.length} HTML file(s).`);
