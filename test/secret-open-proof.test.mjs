import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const HOST = '127.0.0.1';
const PORT = 4327;
const BASE_URL = `http://${HOST}:${PORT}`;
const OPEN_PROOF_INFO = 'burnvelope-open-proof-v1';
const OPEN_PROOF_HEADER = 'X-Burnvelope-Proof';

let server;
let persistDir;
let serverLog = '';

function toBase64Url(bytes) {
  return Buffer.from(bytes).toString('base64url');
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

async function waitForServer(url, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url, { method: 'GET' });
      if (response.ok || response.status === 404) {
        return;
      }
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server did not start.\n${serverLog}`);
}

async function createSecret({ proofHash, expiresIn = 3600 } = {}) {
  const clientKey = await generateClientKey();
  const encryptedData = await encryptSecret('integration-secret', clientKey);
  const body = { encryptedData, expiresIn };
  if (proofHash) {
    body.proofHash = proofHash;
  } else {
    const proof = await deriveOpenProof(clientKey);
    body.proofHash = await hashOpenProof(proof);
  }

  const response = await fetch(`${BASE_URL}/api/secrets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, 201, JSON.stringify(data));
  return { id: data.id, clientKey, encryptedData };
}

async function openSecret(id, proof) {
  const headers = {};
  if (proof) {
    headers[OPEN_PROOF_HEADER] = proof;
  }
  const response = await fetch(`${BASE_URL}/api/secrets/${id}`, { headers });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { response, data };
}

before(async () => {
  persistDir = await mkdtemp(join(tmpdir(), 'burnvelope-kv-'));
  const encryptionKey = randomBytes(32).toString('base64');
  await writeFile(join(process.cwd(), '.dev.vars'), `ENCRYPTION_KEY=${encryptionKey}\n`);

  server = spawn(
    'npx',
    [
      'astro',
      'dev',
      '--host',
      HOST,
      '--port',
      String(PORT),
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        ASTRO_DEV_TOOLBAR: 'false',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    }
  );

  server.stdout.on('data', (chunk) => {
    serverLog += chunk.toString();
  });
  server.stderr.on('data', (chunk) => {
    serverLog += chunk.toString();
  });

  await waitForServer(`${BASE_URL}/`);
});

after(async () => {
  if (server?.pid) {
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      server.kill('SIGTERM');
    }
  }
  if (persistDir) {
    await rm(persistDir, { recursive: true, force: true });
  }
});

test('opening without a proof fails and leaves a new secret in place', async () => {
  const { id, clientKey } = await createSecret();

  const missing = await openSecret(id);
  assert.equal(missing.response.status, 404);
  assert.equal(missing.data.error, 'Secret not found or already viewed');

  const proof = await deriveOpenProof(clientKey);
  const opened = await openSecret(id, proof);
  assert.equal(opened.response.status, 200);
  assert.equal(typeof opened.data.encryptedData, 'string');

  const second = await openSecret(id, proof);
  assert.equal(second.response.status, 404);
});

test('opening with a wrong proof fails and leaves a new secret in place', async () => {
  const { id, clientKey } = await createSecret();
  const wrongProof = toBase64Url(randomBytes(32));

  const wrong = await openSecret(id, wrongProof);
  assert.equal(wrong.response.status, 404);
  assert.equal(wrong.data.error, 'Secret not found or already viewed');

  const proof = await deriveOpenProof(clientKey);
  const opened = await openSecret(id, proof);
  assert.equal(opened.response.status, 200);

  const second = await openSecret(id, proof);
  assert.equal(second.response.status, 404);
});

test('the right proof opens a new secret once', async () => {
  const { id, clientKey } = await createSecret();
  const proof = await deriveOpenProof(clientKey);

  const opened = await openSecret(id, proof);
  assert.equal(opened.response.status, 200);
  assert.equal(typeof opened.data.encryptedData, 'string');

  const second = await openSecret(id, proof);
  assert.equal(second.response.status, 404);
});

test('legacy secrets created without a proof hash can still be opened', async () => {
  const clientKey = await generateClientKey();
  const encryptedData = await encryptSecret('legacy-secret', clientKey);
  const created = await fetch(`${BASE_URL}/api/secrets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ encryptedData, expiresIn: 3600 }),
  });
  const createdBody = await created.json();
  assert.equal(created.status, 201, JSON.stringify(createdBody));

  const opened = await openSecret(createdBody.id);
  assert.equal(opened.response.status, 200);
  assert.equal(typeof opened.data.encryptedData, 'string');

  const second = await openSecret(createdBody.id);
  assert.equal(second.response.status, 404);
});

test('HEAD has no side effects on a proof-protected secret', async () => {
  const { id, clientKey } = await createSecret();

  const head = await fetch(`${BASE_URL}/api/secrets/${id}`, { method: 'HEAD' });
  assert.equal(head.status, 405);
  assert.equal(await head.text(), '');

  const proof = await deriveOpenProof(clientKey);
  const opened = await openSecret(id, proof);
  assert.equal(opened.response.status, 200);
});

test('create and open requests do not include the encryption key', async () => {
  const { id, clientKey } = await createSecret();
  const proof = await deriveOpenProof(clientKey);
  const proofHash = await hashOpenProof(proof);

  assert.notEqual(proof, clientKey);
  assert.notEqual(proofHash, clientKey);
  assert.equal(createHash('sha256').update(Buffer.from(proof, 'base64url')).digest('base64url'), proofHash);

  const opened = await openSecret(id, proof);
  assert.equal(opened.response.status, 200);
  assert.equal(JSON.stringify(opened.data).includes(clientKey), false);
});
