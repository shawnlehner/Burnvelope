/**
 * GET /api/secrets/:id
 * Retrieves and deletes a secret (one-time view)
 */

import type { APIContext } from 'astro';
import { scheduleDailyCount, waitUntilFromLocals } from '../../../lib/daily-counts';
import { OPEN_PROOF_HEADER, proofMatchesHash } from '../../../lib/open-proof';

interface StoredSecret {
  data: string;
  createdAt: number;
  proofHash?: string;
}

interface GetSecretResponse {
  encryptedData: string;
}

interface ErrorResponse {
  error: string;
}

const GENERIC_NOT_FOUND = 'Secret not found or already viewed';

export async function GET(context: APIContext): Promise<Response> {
  const { params, locals, request } = context;
  const id = params.id as string;

  // Access Cloudflare runtime - try both possible locations
  const runtime = (locals as any).runtime ?? locals;
  const env = runtime?.env ?? runtime;

  // CORS headers
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': `Content-Type, ${OPEN_PROOF_HEADER}`,
    'Cache-Control': 'no-store',
  };

  try {
    // Validate environment bindings
    if (!env?.SECRETS) {
      console.error('Secret API is not configured');
      return jsonResponse<ErrorResponse>(
        { error: 'Failed to retrieve secret' },
        500,
        corsHeaders
      );
    }

    if (!env?.ENCRYPTION_KEY) {
      console.error('Secret API is not configured');
      return jsonResponse<ErrorResponse>(
        { error: 'Failed to retrieve secret' },
        500,
        corsHeaders
      );
    }

    // Validate ID format
    if (!id || id.length < 6 || id.length > 12) {
      return jsonResponse<ErrorResponse>(
        { error: 'Invalid secret ID' },
        400,
        corsHeaders
      );
    }

    const key = `secret:${id}`;

    // Retrieve secret from KV
    const stored = await env.SECRETS.get(key);

    if (!stored) {
      return jsonResponse<ErrorResponse>(
        { error: GENERIC_NOT_FOUND },
        404,
        corsHeaders
      );
    }

    // Parse stored data
    const secretData: StoredSecret = JSON.parse(stored);

    // New secrets require a proof derived from the link key.
    // A missing or wrong proof leaves the secret in place.
    if (secretData.proofHash !== undefined) {
      const providedProof = request.headers.get(OPEN_PROOF_HEADER);
      const matched = typeof secretData.proofHash === 'string'
        ? await proofMatchesHash(providedProof, secretData.proofHash)
        : false;
      if (!matched) {
        return jsonResponse<ErrorResponse>(
          { error: GENERIC_NOT_FOUND },
          404,
          corsHeaders
        );
      }
    }

    // Delete immediately (one-time use)
    await env.SECRETS.delete(key);

    // Decrypt server-side encryption
    const clientEncrypted = await serverDecrypt(secretData.data, env.ENCRYPTION_KEY);

    scheduleDailyCount({
      request,
      kv: env.SECRETS,
      kind: 'opened',
      waitUntil: waitUntilFromLocals(locals),
    });

    return jsonResponse<GetSecretResponse>(
      { encryptedData: clientEncrypted },
      200,
      corsHeaders
    );
  } catch (error) {
    console.error('Error retrieving secret:', error instanceof Error ? error.name : 'unknown');
    return jsonResponse<ErrorResponse>(
      { error: 'Failed to retrieve secret' },
      500,
      corsHeaders
    );
  }
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': `Content-Type, ${OPEN_PROOF_HEADER}`,
      'Cache-Control': 'no-store',
    },
  });
}

// HEAD must not run GET: that handler deletes the stored secret.
export async function HEAD(): Promise<Response> {
  return new Response(null, {
    status: 405,
    headers: {
      Allow: 'GET, OPTIONS',
      'Content-Length': '0',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': `Content-Type, ${OPEN_PROOF_HEADER}`,
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Server-side decryption using AES-GCM
 */
async function serverDecrypt(encryptedData: string, keyBase64: string): Promise<string> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  // Decode combined data
  const combined = new Uint8Array(base64ToArrayBuffer(encryptedData));

  // Extract: salt (16) + iv (12) + ciphertext
  const salt = combined.slice(0, 16);
  const iv = combined.slice(16, 28);
  const ciphertext = combined.slice(28);

  // Derive key from environment secret
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    base64ToArrayBuffer(keyBase64),
    'HKDF',
    false,
    ['deriveKey']
  );

  // Derive decryption key using same salt
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: encoder.encode('burnvelope-server-encryption'),
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  // Decrypt
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    key,
    ciphertext
  );

  return decoder.decode(decrypted);
}

function jsonResponse<T>(data: T, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}
