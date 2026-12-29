import assert from 'node:assert/strict';
import { randomBytes, webcrypto } from 'node:crypto';
import { register } from 'node:module';
import { test } from 'node:test';
import {
  COUNT_MARKER_VALUE,
  markerExpiration,
  utcDay,
} from '../src/lib/daily-counts.ts';

register(new URL('./ts-ext-loader.mjs', import.meta.url));

const { POST, OPTIONS: OPTIONS_CREATE } = await import('../src/pages/api/secrets.ts');
const { GET, HEAD, OPTIONS: OPTIONS_OPEN } = await import('../src/pages/api/secrets/[id].ts');

const OPEN_PROOF_INFO = 'burnvelope-open-proof-v1';
const OPEN_PROOF_HEADER = 'X-Burnvelope-Proof';
const CHECK_HEADER = 'X-Burnvelope-Check';
const MARKER_KEY = /^count:(created|opened):(\d{4}-\d{2}-\d{2}):([0-9a-f]{32})$/;
const PLAINTEXT = 'count-test-secret-do-not-store';
const ENCRYPTION_KEY = randomBytes(32).toString('base64');

function toBase64Url(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

class MemoryKV {
  constructor({ failCountWrites = false, countWriteGate = null } = {}) {
    this.store = new Map();
    this.failCountWrites = failCountWrites;
    this.countWriteGate = countWriteGate;
  }

  async get(key) {
    return this.store.has(key) ? this.store.get(key).value : null;
  }

  async put(key, value, options = {}) {
    if (key.startsWith('count:') && this.countWriteGate) {
      await this.countWriteGate;
    }
    if (key.startsWith('count:') && this.failCountWrites) {
      throw new Error('marker write failed');
    }
    this.store.set(key, {
      value: String(value),
      expiration: options.expiration,
    });
  }

  async delete(key) {
    this.store.delete(key);
  }

  keys() {
    return [...this.store.keys()];
  }

  markers(kind) {
    return this.keys()
      .filter((key) => key.startsWith(kind ? `count:${kind}:` : 'count:'))
      .map((key) => ({ name: key, ...this.store.get(key) }));
  }
}

function createRuntime(kv) {
  const pending = [];
  return {
    pending,
    locals: {
      runtime: {
        env: {
          SECRETS: kv,
          ENCRYPTION_KEY,
        },
        ctx: {
          waitUntil(promise) {
            pending.push(Promise.resolve(promise));
          },
        },
      },
    },
    async flush() {
      await Promise.all(pending.splice(0));
    },
  };
}

async function generateClientKey() {
  const key = await webcrypto.subtle.generateKey(
    { name: 'AES-GCM', length: 128 },
    true,
    ['encrypt', 'decrypt']
  );
  const raw = await webcrypto.subtle.exportKey('raw', key);
  return toBase64Url(raw);
}

async function deriveOpenProof(keyBase64url) {
  const rawKey = Buffer.from(keyBase64url, 'base64url');
  const keyMaterial = await webcrypto.subtle.importKey(
    'raw',
    rawKey,
    'HKDF',
    false,
    ['deriveBits']
  );
  const bits = await webcrypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: new TextEncoder().encode(OPEN_PROOF_INFO),
    },
    keyMaterial,
    256
  );
  return toBase64Url(bits);
}

async function hashOpenProof(proofBase64url) {
  const digest = await webcrypto.subtle.digest(
    'SHA-256',
    Buffer.from(proofBase64url, 'base64url')
  );
  return toBase64Url(digest);
}

async function encryptSecret(plaintext, keyBase64url) {
  const rawKey = Buffer.from(keyBase64url, 'base64url');
  const key = await webcrypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'AES-GCM', length: 128 },
    false,
    ['encrypt']
  );
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await webcrypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    key,
    new TextEncoder().encode(plaintext)
  );
  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), iv.length);
  return Buffer.from(combined).toString('base64');
}

async function postSecret(runtime, body, extraHeaders = {}) {
  const request = new Request('https://www.burnvelope.com/api/secrets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  });
  return POST({ request, locals: runtime.locals });
}

async function createSecret(runtime, { proof = true, headers = {} } = {}) {
  const clientKey = await generateClientKey();
  const encryptedData = await encryptSecret(PLAINTEXT, clientKey);
  const openProof = await deriveOpenProof(clientKey);
  const proofHash = await hashOpenProof(openProof);
  const payload = proof
    ? { encryptedData, expiresIn: 3600, proofHash }
    : { encryptedData, expiresIn: 3600 };
  const response = await postSecret(runtime, payload, headers);
  const data = await response.json();
  assert.equal(response.status, 201, JSON.stringify(data));
  await runtime.flush();
  return { id: data.id, clientKey, proof: openProof, proofHash, encryptedData };
}

async function openSecret(runtime, id, proof, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (proof) {
    headers[OPEN_PROOF_HEADER] = proof;
  }
  const request = new Request(`https://www.burnvelope.com/api/secrets/${id}`, {
    method: 'GET',
    headers,
  });
  const response = await GET({
    request,
    locals: runtime.locals,
    params: { id },
  });
  const data = await response.json();
  await runtime.flush();
  return { response, data };
}

function assertMarkerPrivacy(kv, secrets) {
  const day = utcDay();
  const expectedExpiration = markerExpiration(day);

  for (const marker of kv.markers()) {
    const match = marker.name.match(MARKER_KEY);
    assert.ok(match, `unexpected marker key ${marker.name}`);
    assert.equal(match[2], day);
    assert.equal(marker.expiration, expectedExpiration);
    assert.equal(marker.value, COUNT_MARKER_VALUE);

    for (const secret of secrets) {
      for (const needle of [secret.id, secret.proof, secret.proofHash, secret.encryptedData, secret.clientKey, PLAINTEXT]) {
        if (!needle) continue;
        assert.equal(marker.name.includes(needle), false);
        assert.equal(marker.value.includes(needle), false);
      }
    }
  }
}

test('a successful create writes one created marker', async () => {
  const kv = new MemoryKV();
  const runtime = createRuntime(kv);
  const secret = await createSecret(runtime);

  assert.equal(kv.markers('created').length, 1);
  assert.equal(kv.markers('opened').length, 0);
  assertMarkerPrivacy(kv, [secret]);
});

test('a successful open writes one opened marker', async () => {
  const kv = new MemoryKV();
  const runtime = createRuntime(kv);
  const secret = await createSecret(runtime);

  const opened = await openSecret(runtime, secret.id, secret.proof);
  assert.equal(opened.response.status, 200);
  assert.equal(typeof opened.data.encryptedData, 'string');
  assert.equal(kv.markers('created').length, 1);
  assert.equal(kv.markers('opened').length, 1);
  assertMarkerPrivacy(kv, [secret]);
});

test('rejected creates write no markers', async () => {
  const kv = new MemoryKV();
  const runtime = createRuntime(kv);
  const clientKey = await generateClientKey();
  const encryptedData = await encryptSecret(PLAINTEXT, clientKey);

  const missing = await postSecret(runtime, {});
  assert.equal(missing.status, 400);

  const tooLarge = await postSecret(runtime, { encryptedData: 'A'.repeat(100 * 1024 + 1), expiresIn: 3600 });
  assert.equal(tooLarge.status, 413);

  const badProof = await postSecret(runtime, { encryptedData, expiresIn: 3600, proofHash: 'short' });
  assert.equal(badProof.status, 400);

  await runtime.flush();
  assert.equal(kv.markers().length, 0);
});

test('refused, missing, and repeated opens write no opened markers', async () => {
  const kv = new MemoryKV();
  const runtime = createRuntime(kv);
  const secret = await createSecret(runtime);

  const missingProof = await openSecret(runtime, secret.id);
  assert.equal(missingProof.response.status, 404);

  const wrongProof = await openSecret(runtime, secret.id, toBase64Url(randomBytes(32)));
  assert.equal(wrongProof.response.status, 404);

  const unknown = await openSecret(runtime, 'missing1', secret.proof);
  assert.equal(unknown.response.status, 404);

  assert.equal(kv.markers('opened').length, 0);

  const opened = await openSecret(runtime, secret.id, secret.proof);
  assert.equal(opened.response.status, 200);
  assert.equal(kv.markers('opened').length, 1);

  const repeated = await openSecret(runtime, secret.id, secret.proof);
  assert.equal(repeated.response.status, 404);
  assert.equal(kv.markers('opened').length, 1);
});

test('HEAD and OPTIONS write no markers', async () => {
  const kv = new MemoryKV();
  const runtime = createRuntime(kv);
  const secret = await createSecret(runtime);

  const head = await HEAD();
  assert.equal(head.status, 405);

  const optionsCreate = await OPTIONS_CREATE();
  assert.equal(optionsCreate.ok, true);

  const optionsOpen = await OPTIONS_OPEN();
  assert.equal(optionsOpen.ok, true);

  await runtime.flush();
  assert.equal(kv.markers('created').length, 1);
  assert.equal(kv.markers('opened').length, 0);

  const opened = await openSecret(runtime, secret.id, secret.proof);
  assert.equal(opened.response.status, 200);
});

test('X-Burnvelope-Check requests work and write no markers', async () => {
  const kv = new MemoryKV();
  const runtime = createRuntime(kv);
  const secret = await createSecret(runtime, { headers: { [CHECK_HEADER]: '1' } });
  const opened = await openSecret(runtime, secret.id, secret.proof, { [CHECK_HEADER]: '1' });
  assert.equal(opened.response.status, 200);
  assert.equal(kv.markers().length, 0);
});

test('count keys are not reachable through the secrets API', async () => {
  const kv = new MemoryKV();
  const runtime = createRuntime(kv);
  await createSecret(runtime);
  const marker = kv.markers('created')[0];
  assert.ok(marker);

  const request = new Request(`https://www.burnvelope.com/api/secrets/${encodeURIComponent(marker.name)}`);
  const response = await GET({
    request,
    locals: runtime.locals,
    params: { id: marker.name },
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.error, 'Invalid secret ID');
  assert.equal(body.encryptedData, undefined);
  assert.equal(kv.store.get(marker.name).value, COUNT_MARKER_VALUE);
});

test('links created before and after the proof change still open once', async () => {
  const kv = new MemoryKV();
  const runtime = createRuntime(kv);

  const legacy = await createSecret(runtime, { proof: false });
  const legacyOpen = await openSecret(runtime, legacy.id);
  assert.equal(legacyOpen.response.status, 200);
  const legacyAgain = await openSecret(runtime, legacy.id);
  assert.equal(legacyAgain.response.status, 404);

  const current = await createSecret(runtime, { proof: true });
  const currentOpen = await openSecret(runtime, current.id, current.proof);
  assert.equal(currentOpen.response.status, 200);
  const currentAgain = await openSecret(runtime, current.id, current.proof);
  assert.equal(currentAgain.response.status, 404);
});

test('creating and opening still succeed when marker writes fail', async () => {
  const kv = new MemoryKV({ failCountWrites: true });
  const runtime = createRuntime(kv);
  const secret = await createSecret(runtime);
  const opened = await openSecret(runtime, secret.id, secret.proof);
  assert.equal(opened.response.status, 200);
  assert.equal(typeof opened.data.encryptedData, 'string');
  assert.equal(kv.markers().length, 0);
});

test('counting uses waitUntil and does not delay create or open', async () => {
  let release;
  const countWriteGate = new Promise((resolve) => {
    release = resolve;
  });
  const kv = new MemoryKV({ countWriteGate });
  const runtime = createRuntime(kv);

  const clientKey = await generateClientKey();
  const encryptedData = await encryptSecret(PLAINTEXT, clientKey);
  const started = Date.now();
  const created = await postSecret(runtime, { encryptedData, expiresIn: 3600 });
  const createdBody = await created.json();
  assert.equal(created.status, 201, JSON.stringify(createdBody));
  assert.equal(Date.now() - started < 1000, true);
  assert.equal(runtime.pending.length, 1);
  assert.equal(kv.markers('created').length, 0);

  release();
  await runtime.flush();
  assert.equal(kv.markers('created').length, 1);

  let releaseOpen;
  kv.countWriteGate = new Promise((resolve) => {
    releaseOpen = resolve;
  });
  const openStarted = Date.now();
  const opened = await GET({
    request: new Request(`https://www.burnvelope.com/api/secrets/${createdBody.id}`),
    locals: runtime.locals,
    params: { id: createdBody.id },
  });
  assert.equal(opened.status, 200);
  assert.equal(Date.now() - openStarted < 1000, true);
  assert.equal(runtime.pending.length, 1);
  assert.equal(kv.markers('opened').length, 0);

  releaseOpen();
  await runtime.flush();
  assert.equal(kv.markers('opened').length, 1);
});
