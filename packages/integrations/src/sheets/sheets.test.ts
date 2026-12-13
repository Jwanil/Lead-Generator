import { MemoryUsageTracker } from '@leadgen/core/usage';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { GOOGLE_TOKEN_URL, GoogleOAuth } from '../google/oauth';
import { server } from '../testing/msw';
import { GoogleSheetsClient } from './google';

const BASE = 'https://sheets.googleapis.com/v4/spreadsheets/SHEET1/values';

it('clears then writes values and records google_sheets:write', async () => {
  const calls: string[] = [];
  let put: unknown;
  server.use(
    http.post(GOOGLE_TOKEN_URL, () => HttpResponse.json({ access_token: 'tok', expires_in: 3600 })),
    http.post(`${BASE}/:range`, ({ request, params }) => {
      calls.push(`POST ${decodeURIComponent(String(params.range))}`);
      expect(request.headers.get('authorization')).toBe('Bearer tok');
      return HttpResponse.json({});
    }),
    http.put(`${BASE}/:range`, async ({ request, params }) => {
      const u = new URL(request.url);
      calls.push(
        `PUT ${decodeURIComponent(String(params.range))} ${u.searchParams.get('valueInputOption')}`,
      );
      put = await request.json();
      return HttpResponse.json({});
    }),
  );
  const usage = new MemoryUsageTracker();
  const c = new GoogleSheetsClient({
    oauth: new GoogleOAuth({ clientId: 'c', clientSecret: 's', refreshToken: 'r' }),
    usage,
  });
  const rows = [
    ['name', 'n'],
    ['Café ₹', 2],
    [null, 3],
  ];
  await c.replaceValues('SHEET1', 'Leads', rows);
  expect(calls).toEqual(['POST Leads!A1:clear', 'PUT Leads!A1 RAW']);
  expect(put).toEqual({ values: rows });
  expect(usage.records).toContainEqual(
    expect.objectContaining({ provider: 'google_sheets', endpoint: 'write' }),
  );
});

it('throws on non-2xx', async () => {
  server.use(
    http.post(GOOGLE_TOKEN_URL, () => HttpResponse.json({ access_token: 'tok', expires_in: 3600 })),
    http.post(`${BASE}/:range`, () => new HttpResponse('x', { status: 403 })),
  );
  const c = new GoogleSheetsClient({
    oauth: new GoogleOAuth({ clientId: 'c', clientSecret: 's', refreshToken: 'r' }),
    usage: new MemoryUsageTracker(),
  });
  await expect(c.replaceValues('SHEET1', 'Leads', [])).rejects.toThrow(/403/);
});
