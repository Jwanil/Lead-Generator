// OAuth 2.0 access tokens for Google APIs (Gmail, Calendar, Sheets) from a stored refresh
// token. The refresh token and client secret never appear in errors or logs.

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

/** Tokens are refreshed this long before Google says they expire. */
const EARLY_REFRESH_MS = 60_000;

export class GoogleOAuth {
  private cached: { token: string; expiresAt: number } | null = null;
  private inflight: Promise<string> | null = null;

  constructor(
    private readonly o: {
      clientId: string;
      clientSecret: string;
      refreshToken: string;
      fetchImpl?: typeof fetch;
      /** Clock for tests; defaults to Date.now. */
      now?: () => number;
    },
  ) {}

  /** A cached access token, refreshed when it is within 60 s of `expires_in`. */
  async accessToken(): Promise<string> {
    const now = (this.o.now ?? Date.now)();
    if (this.cached && now < this.cached.expiresAt) return this.cached.token;
    this.inflight ??= this.refresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /** Forget the cached token, e.g. after a 401, so the next call refreshes it. */
  invalidate(): void {
    this.cached = null;
  }

  private async refresh(): Promise<string> {
    const fetchImpl = this.o.fetchImpl ?? fetch;
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: this.o.clientId,
      client_secret: this.o.clientSecret,
      refresh_token: this.o.refreshToken,
    });
    let res: Response;
    try {
      res = await fetchImpl(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      });
    } catch (err) {
      // The cause is a network error (no request body in it), safe to keep.
      throw new Error(`Google OAuth token request failed: ${this.redact(String(err))}`, {
        cause: err,
      });
    }
    const json = (await res.json().catch(() => null)) as {
      access_token?: unknown;
      expires_in?: unknown;
      error?: unknown;
    } | null;
    if (!res.ok || typeof json?.access_token !== 'string') {
      const code = typeof json?.error === 'string' ? ` (${this.redact(json.error)})` : '';
      throw new Error(`Google OAuth token request failed: HTTP ${res.status}${code}`);
    }
    const expiresInS = typeof json.expires_in === 'number' ? json.expires_in : 3600;
    const now = (this.o.now ?? Date.now)();
    this.cached = {
      token: json.access_token,
      expiresAt: now + expiresInS * 1000 - EARLY_REFRESH_MS,
    };
    return json.access_token;
  }

  private redact(s: string): string {
    let out = s;
    for (const secret of [this.o.refreshToken, this.o.clientSecret]) {
      if (secret) out = out.split(secret).join('[redacted]');
    }
    return out;
  }
}
