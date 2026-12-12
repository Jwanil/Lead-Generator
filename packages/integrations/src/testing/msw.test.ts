import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from './msw';

describe('msw guard', () => {
  it('fails an outbound request that has no handler', async () => {
    const unhandled: string[] = [];
    server.events.on('request:unhandled', ({ request }) => unhandled.push(request.url));
    await expect(fetch('https://api.example.test/unmocked')).rejects.toThrow();
    expect(unhandled).toEqual(['https://api.example.test/unmocked']);
    server.events.removeAllListeners();
  });

  it('serves a request that has a handler', async () => {
    server.use(http.get('https://api.example.test/ok', () => HttpResponse.json({ ok: true })));
    const res = await fetch('https://api.example.test/ok');
    expect(await res.json()).toEqual({ ok: true });
  });
});
