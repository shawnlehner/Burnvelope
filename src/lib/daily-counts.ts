/**
 * Anonymous daily markers for secrets created and opened.
 * Keys and values contain no secret ID, link, proof, contents, or request metadata.
 */

export const COUNT_CHECK_HEADER = 'X-Burnvelope-Check';
export const COUNT_MARKER_VALUE = '1';
export const COUNT_RETENTION_DAYS = 90;

export type DailyCountKind = 'created' | 'opened';

interface CountKV {
  put(
    key: string,
    value: string,
    options?: { expiration?: number }
  ): Promise<void>;
}

export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function markerExpiration(day: string): number {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const date = Number(day.slice(8, 10));
  return Math.floor(Date.UTC(year, month - 1, date) / 1000) + COUNT_RETENTION_DAYS * 86400;
}

export function shouldSkipDailyCount(request: Request): boolean {
  return request.headers.get(COUNT_CHECK_HEADER) === '1';
}

export function waitUntilFromLocals(locals: unknown): ((promise: Promise<unknown>) => void) | undefined {
  const runtime = (locals as { runtime?: { ctx?: { waitUntil?: unknown } }; ctx?: { waitUntil?: unknown } } | undefined);
  const ctx = runtime?.runtime?.ctx ?? runtime?.ctx;
  const waitUntil = ctx?.waitUntil;
  if (typeof waitUntil !== 'function') {
    return undefined;
  }
  return (promise) => {
    waitUntil.call(ctx, promise);
  };
}

function randomMarkerId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let id = '';
  for (let i = 0; i < bytes.length; i++) {
    id += bytes[i].toString(16).padStart(2, '0');
  }
  return id;
}

export async function writeDailyCountMarker(kv: CountKV, kind: DailyCountKind): Promise<void> {
  const day = utcDay();
  const key = `count:${kind}:${day}:${randomMarkerId()}`;
  await kv.put(key, COUNT_MARKER_VALUE, {
    expiration: markerExpiration(day),
  });
}

export function scheduleDailyCount(options: {
  request: Request;
  kv: CountKV;
  kind: DailyCountKind;
  waitUntil?: (promise: Promise<unknown>) => void;
}): void {
  try {
    if (shouldSkipDailyCount(options.request)) {
      return;
    }

    const work = writeDailyCountMarker(options.kv, options.kind).catch(() => {
      // Counting must not affect creating or opening a secret.
    });

    if (typeof options.waitUntil === 'function') {
      options.waitUntil(work);
    }
  } catch {
    // Ignore marker scheduling failures.
  }
}
