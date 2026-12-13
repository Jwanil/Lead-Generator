import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { UsageRecord } from '@leadgen/core/usage';
import { GOOGLE_TOKEN_URL, GoogleOAuth } from '../google/oauth';
import { server } from '../testing/msw';
import { GmailPoller } from './gmail-poller';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

const rawMsg = (n: string, subject = `s${n}`) =>
  Buffer.from(
    `From: c${n}@shop.example\r\nTo: me@leadgen.example\r\nSubject: ${subject}\r\nMessage-ID: <${n}@shop.example>\r\nDate: Tue, 03 Nov 2026 10:15:00 +0530\r\n\r\nhello ${n}`,
  ).toString('base64url');

function setup() {
  const usage: UsageRecord[] = [];
  const authHeaders: (string | null)[] = [];
  server.use(
    http.post(GOOGLE_TOKEN_URL, () =>
      HttpResponse.json({ access_token: 'tok-1', expires_in: 3600 }),
    ),
  );
  const poller = new GmailPoller({
    mailboxId: 'mb1',
    oauth: new GoogleOAuth({ clientId: 'c', clientSecret: 's', refreshToken: 'r' }),
    usage: { record: async (r) => void usage.push(r) },
  });
  return { poller, usage, authHeaders };
}

describe('GmailPoller', () => {
  it('with a null cursor returns no messages and the profile historyId', async () => {
    const { poller, usage } = setup();
    let auth: string | null = null;
    server.use(
      http.get(`${BASE}/profile`, ({ request }) => {
        auth = request.headers.get('authorization');
        return HttpResponse.json({ emailAddress: 'me@leadgen.example', historyId: '5000' });
      }),
    );
    expect(await poller.poll(null)).toEqual({ messages: [], cursor: '5000' });
    expect(auth).toBe('Bearer tok-1');
    expect(usage).toEqual([expect.objectContaining({ provider: 'gmail', endpoint: 'poll' })]);
  });

  it('walks history pages, dedupes ids, fetches raw and returns the response historyId', async () => {
    const { poller } = setup();
    const urls: URL[] = [];
    server.use(
      http.get(`${BASE}/history`, ({ request }) => {
        const u = new URL(request.url);
        urls.push(u);
        if (!u.searchParams.get('pageToken')) {
          return HttpResponse.json({
            historyId: '6000',
            nextPageToken: 'p2',
            history: [{ messagesAdded: [{ message: { id: 'a', threadId: 'ta' } }] }],
          });
        }
        return HttpResponse.json({
          historyId: '6100',
          history: [
            { messagesAdded: [{ message: { id: 'a', threadId: 'ta' } }] },
            { messagesAdded: [{ message: { id: 'b', threadId: 'tb' } }] },
          ],
        });
      }),
      http.get(`${BASE}/messages/:id`, ({ params, request }) => {
        expect(new URL(request.url).searchParams.get('format')).toBe('raw');
        const id = String(params.id);
        return HttpResponse.json({ id, threadId: `t${id}`, raw: rawMsg(id) });
      }),
    );
    const r = await poller.poll('5000');
    expect(urls[0]!.searchParams.get('startHistoryId')).toBe('5000');
    expect(urls[0]!.searchParams.get('historyTypes')).toBe('messageAdded');
    expect(urls[0]!.searchParams.get('labelId')).toBe('INBOX');
    expect(urls[1]!.searchParams.get('pageToken')).toBe('p2');
    expect(r.messages.map((m) => [m.providerMsgId, m.threadId])).toEqual([
      ['a', 'ta'],
      ['b', 'tb'],
    ]);
    expect(r.messages[0]!.from).toBe('ca@shop.example');
    expect(r.cursor).toBe('6100');
  });

  it('keeps the cursor when history is empty', async () => {
    const { poller } = setup();
    server.use(http.get(`${BASE}/history`, () => HttpResponse.json({ historyId: '5000' })));
    expect(await poller.poll('5000')).toEqual({ messages: [], cursor: '5000' });
  });

  it('recovers from an expired cursor (404) with a bounded messages.list', async () => {
    const { poller } = setup();
    let listUrl: URL | null = null;
    server.use(
      http.get(`${BASE}/history`, () =>
        HttpResponse.json(
          { error: { code: 404, message: 'Requested entity was not found.' } },
          { status: 404 },
        ),
      ),
      http.get(`${BASE}/messages`, ({ request }) => {
        listUrl = new URL(request.url);
        return HttpResponse.json({
          messages: [
            { id: 'x', threadId: 'tx' },
            { id: 'y', threadId: 'ty' },
          ],
        });
      }),
      http.get(`${BASE}/profile`, () => HttpResponse.json({ historyId: '9000' })),
      http.get(`${BASE}/messages/:id`, ({ params }) =>
        HttpResponse.json({
          id: params.id,
          threadId: `t${String(params.id)}`,
          raw: rawMsg(String(params.id)),
        }),
      ),
    );
    const r = await poller.poll('1');
    expect(listUrl!.searchParams.get('q')).toBe('newer_than:2d in:inbox');
    expect(listUrl!.searchParams.get('maxResults')).toBe('100');
    expect(r.messages.map((m) => m.providerMsgId)).toEqual(['x', 'y']);
    expect(r.cursor).toBe('9000');
  });

  it('skips a history message that 404s on fetch and still advances the cursor', async () => {
    const { poller } = setup();
    server.use(
      http.get(`${BASE}/history`, () =>
        HttpResponse.json({
          historyId: '7000',
          history: [
            { messagesAdded: [{ message: { id: 'gone', threadId: 'tg' } }] },
            { messagesAdded: [{ message: { id: 'kept', threadId: 'tk' } }] },
          ],
        }),
      ),
      http.get(`${BASE}/messages/:id`, ({ params }) => {
        const id = String(params.id);
        if (id === 'gone') return HttpResponse.json({}, { status: 404 });
        return HttpResponse.json({ id, threadId: `t${id}`, raw: rawMsg(id) });
      }),
    );
    const r = await poller.poll('5000');
    expect(r.messages.map((m) => m.providerMsgId)).toEqual(['kept']);
    expect(r.cursor).toBe('7000');
  });

  it('surfaces non-404 history errors without leaking the token', async () => {
    const { poller } = setup();
    server.use(http.get(`${BASE}/history`, () => HttpResponse.json({}, { status: 500 })));
    const err = await poller.poll('1').catch((e: Error) => e);
    expect((err as Error).message).toContain('500');
    expect((err as Error).message).not.toContain('tok-1');
  });
});
