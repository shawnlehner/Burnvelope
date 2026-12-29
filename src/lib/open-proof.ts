/**
 * Server-side helpers for the open-proof check.
 * The encryption key never reaches the server. Only a hash of a
 * domain-separated proof is stored, and the proof is sent in a header.
 */

export const OPEN_PROOF_HEADER = 'X-Burnvelope-Proof';
export const OPEN_PROOF_BYTES = 32;
export const OPEN_PROOF_HASH_BYTES = 32;
export const OPEN_PROOF_ENCODED_LENGTH = 43;

export function decodeBase64Url(value: string): Uint8Array | null {
  try {
    if (!value || value.length !== OPEN_PROOF_ENCODED_LENGTH || /[^A-Za-z0-9_-]/.test(value)) {
      return null;
    }

    let base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padding = base64.length % 4;
    if (padding) {
      base64 += '='.repeat(4 - padding);
    }

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function isValidProofHash(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== OPEN_PROOF_ENCODED_LENGTH) return false;
  const decoded = decodeBase64Url(value);
  return decoded !== null && decoded.byteLength === OPEN_PROOF_HASH_BYTES;
}

export async function hashProofBytes(proofBytes: Uint8Array): Promise<Uint8Array> {
  const bytes = new Uint8Array(proofBytes.byteLength);
  bytes.set(proofBytes);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return new Uint8Array(digest);
}

/**
 * Constant-time comparison. Length mismatches still walk a dummy buffer
 * so the result does not depend on an early return after a short compare.
 */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  const length = Math.max(a.length, b.length, 1);
  let diff = a.length === b.length ? 0 : 1;

  for (let i = 0; i < length; i++) {
    const left = i < a.length ? a[i] : 0;
    const right = i < b.length ? b[i] : 0;
    diff |= left ^ right;
  }

  return diff === 0;
}

export async function proofMatchesHash(
  proofHeader: string | null,
  storedHash: string
): Promise<boolean> {
  const storedBytes = decodeBase64Url(storedHash);
  const dummyStored = new Uint8Array(OPEN_PROOF_HASH_BYTES);
  const expected = storedBytes && storedBytes.byteLength === OPEN_PROOF_HASH_BYTES
    ? storedBytes
    : dummyStored;

  const proofBytes = proofHeader ? decodeBase64Url(proofHeader) : null;
  const usableProof = proofBytes && proofBytes.byteLength === OPEN_PROOF_BYTES
    ? proofBytes
    : new Uint8Array(OPEN_PROOF_BYTES);

  const actualHash = await hashProofBytes(usableProof);
  const matched = timingSafeEqual(actualHash, expected);

  return Boolean(
    proofHeader &&
    proofBytes &&
    proofBytes.byteLength === OPEN_PROOF_BYTES &&
    storedBytes &&
    storedBytes.byteLength === OPEN_PROOF_HASH_BYTES &&
    matched
  );
}
