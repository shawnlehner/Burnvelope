#!/usr/bin/env node
/**
 * Start the Cloudflare Pages local runtime for tests.
 * Uses local KV, a throwaway ENCRYPTION_KEY, and never talks to production.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const persistDir = resolve(root, '.wrangler/ci-state');
const port = process.env.PAGES_DEV_PORT || '8788';
const host = '127.0.0.1';

if (process.env.CLOUDFLARE_API_TOKEN || process.env.CF_API_TOKEN) {
  console.error('Refusing to start: Cloudflare API credentials are set.');
  process.exit(1);
}

rmSync(persistDir, { recursive: true, force: true });
mkdirSync(persistDir, { recursive: true });

const encryptionKey = randomBytes(32).toString('base64');
writeFileSync(resolve(root, '.dev.vars'), `ENCRYPTION_KEY=${encryptionKey}\n`, {
  mode: 0o600,
});

const wrangler = resolve(root, 'node_modules/.bin/wrangler');
const child = spawn(
  wrangler,
  [
    'pages',
    'dev',
    'dist',
    '--kv',
    'SECRETS',
    '--kv',
    'SESSION',
    '--compatibility-date',
    '2025-08-15',
    '--compatibility-flag',
    'nodejs_compat',
    '--persist-to',
    persistDir,
    '--ip',
    host,
    '--port',
    port,
    '--show-interactive-dev-session=false',
  ],
  {
    cwd: root,
    env: {
      ...process.env,
      CI: '1',
      WRANGLER_SEND_METRICS: 'false',
    },
    stdio: 'inherit',
  }
);

const shutdown = (signal) => {
  if (!child.killed) child.kill(signal);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
child.on('exit', (code, signal) => {
  if (signal) process.exit(1);
  process.exit(code ?? 1);
});
