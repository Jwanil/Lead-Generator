const MAX_ATTEMPTS = 3;
const MAX_WAIT_MS = 10_000;

/** fetch that retries on 429 (Retry-After seconds, else exponential backoff). */
export async function fetchWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetchImpl(url, init);
    if (res.status !== 429 || attempt >= MAX_ATTEMPTS) return res;
    const ra = Number(res.headers.get('retry-after'));
    const wait =
      Number.isFinite(ra) && res.headers.has('retry-after') ? ra * 1000 : 500 * 2 ** (attempt - 1);
    await new Promise((r) => setTimeout(r, Math.min(wait, MAX_WAIT_MS)));
  }
}
