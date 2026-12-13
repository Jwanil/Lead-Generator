import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../testing/msw';
import { GOOGLE_TOKEN_URL, GoogleOAuth } from './oauth';

const REFRESH = 'fake-refresh-token-1//abc';
const SECRET = 'fake-client-secret';

function oauth(now: { t: number }) {
  return new GoogleOAuth({
    clientId: 'client-id.apps.googleusercontent.example',
    clientSecret: SECRET,
    refreshToken: REFRESH,
    now: () => now.t,
  });
}

describe('GoogleOAuth', () => {
  it('posts a refresh_token grant and caches the token until 60 s before expiry', async () => {
    const bodies: URLSearchParams[] = [];
    let n = 0;
    server.use(
      http.post(GOOGLE_TOKEN_URL, async ({ request }) => {
        bodies.push(new URLSearchParams(await request.text()));
        n++;
        return HttpResponse.json({ access_token: `token-${n}`, expires_in: 3600 });
      }),
    );
    const now = { t: 1_000_000 };
    const o = oauth(now);
    expect(await o.accessToken()).toBe('token-1');
    expect(bodies[0]?.get('grant_type')).toBe('refresh_token');
    expect(bodies[0]?.get('refresh_token')).toBe(REFRESH);
    expect(bodies[0]?.get('client_id')).toBe('client-id.apps.googleusercontent.example');

    now.t += 3_539_000; // 1 s before the early-refresh point
    expect(await o.accessToken()).toBe('token-1');
    expect(n).toBe(1);

    now.t += 1_000;
    expect(await o.accessToken()).toBe('token-2');
    expect(n).toBe(2);
  });

  it('shares one request between concurrent callers and refreshes after invalidate()', async () => {
    let n = 0;
    server.use(
      http.post(GOOGLE_TOKEN_URL, () => {
        n++;
        return HttpResponse.json({ access_token: `t${n}`, expires_in: 3600 });
      }),
    );
    const o = oauth({ t: 0 });
    expect(await Promise.all([o.accessToken(), o.accessToken()])).toEqual(['t1', 't1']);
    o.invalidate();
    expect(await o.accessToken()).toBe('t2');
  });

  it('never puts the refresh token or client secret in a thrown error', async () => {
    server.use(
      http.post(GOOGLE_TOKEN_URL, () =>
        HttpResponse.json(
          { error: `invalid_grant for ${REFRESH}`, error_description: `Bad ${SECRET}` },
          { status: 400 },
        ),
      ),
    );
    const err = (await oauth({ t: 0 })
      .accessToken()
      .catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain('HTTP 400');
    expect(err.message).not.toContain(REFRESH);
    expect(err.message).not.toContain(SECRET);
  });
});
