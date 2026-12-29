const RATE_LIMIT_MESSAGE =
  'Too many requests from this network. Please wait a few seconds and try again.';

export async function readApiError(response: Response, fallback: string): Promise<string> {
  if (response.status === 429) {
    return RATE_LIMIT_MESSAGE;
  }

  try {
    const data = await response.json();
    if (data && typeof data.error === 'string' && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Non-JSON error bodies, including edge rate-limit pages, use the fallback.
  }

  return fallback;
}

export { RATE_LIMIT_MESSAGE };
