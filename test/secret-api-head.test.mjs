import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const routePath = new URL('../src/pages/api/secrets/[id].ts', import.meta.url);

test('secret API route exports HEAD separately from GET', async () => {
  const source = await readFile(routePath, 'utf8');
  assert.match(source, /export async function GET\(/);
  assert.match(source, /export async function HEAD\(/);
});

test('HEAD handler returns an empty response and does not touch storage', async () => {
  const source = await readFile(routePath, 'utf8');
  const match = source.match(/export async function HEAD\(\): Promise<Response> \{[\s\S]*?\n\}/);
  assert.ok(match, 'HEAD handler is missing');

  const handler = match[0];
  assert.match(handler, /status:\s*405/);
  assert.match(handler, /Content-Length': '0'/);
  assert.match(handler, /new Response\(null/);
  assert.doesNotMatch(handler, /SECRETS|ENCRYPTION_KEY|delete\(|GET\(/);
});
