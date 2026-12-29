import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register(new URL('./ts-ext-loader.mjs', import.meta.url));

const { RATE_LIMIT_MESSAGE, readApiError } = await import('../src/lib/api-error.ts');

test('returns a clear message for HTTP 429 responses', async () => {
  const response = new Response('rate limited', { status: 429 });
  assert.equal(await readApiError(response, 'Failed to create secret'), RATE_LIMIT_MESSAGE);
});

test('reads a JSON error message when the API returns one', async () => {
  const response = new Response(JSON.stringify({ error: 'Payload too large' }), {
    status: 413,
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(await readApiError(response, 'Failed to create secret'), 'Payload too large');
});
