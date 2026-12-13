import type { UsageRecorder } from '@leadgen/core/usage';
import type { GoogleOAuth } from '../google/oauth';
import type { SheetsClient } from './types';

/**
 * Authorised Google API request. Retries once after a 401 with a fresh token. Errors carry the
 * HTTP status only: never the URL query, token or response body.
 */
async function googleFetch(
  oauth: GoogleOAuth,
  fetchImpl: typeof fetch,
  label: string,
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(url, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${await oauth.accessToken()}`,
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    if (res.status === 401 && attempt === 0) {
      oauth.invalidate();
      continue;
    }
    if (!res.ok) throw new Error(`${label} failed: HTTP ${res.status}`);
    return res;
  }
}

export class GoogleSheetsClient implements SheetsClient {
  constructor(
    private readonly o: { oauth: GoogleOAuth; usage: UsageRecorder; fetchImpl?: typeof fetch },
  ) {}

  async replaceValues(
    spreadsheetId: string,
    sheetName: string,
    rows: (string | number | null)[][],
  ): Promise<void> {
    const fetchImpl = this.o.fetchImpl ?? fetch;
    const sheet = /^\w+$/.test(sheetName) ? sheetName : `'${sheetName.replaceAll("'", "''")}'`;
    const range = encodeURIComponent(`${sheet}!A1`);
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}`;
    await googleFetch(this.o.oauth, fetchImpl, 'Google Sheets values.clear', `${base}:clear`, {
      method: 'POST',
      body: {},
    });
    await googleFetch(
      this.o.oauth,
      fetchImpl,
      'Google Sheets values.update',
      `${base}?valueInputOption=RAW`,
      { method: 'PUT', body: { values: rows } },
    );
    await this.o.usage.record({
      provider: 'google_sheets',
      endpoint: 'write',
      units: 1,
      costUsd: 0,
    });
  }
}
