import { simpleParser } from 'mailparser';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { MemoryUsageTracker } from '@leadgen/core/usage';
import { GOOGLE_TOKEN_URL, GoogleOAuth } from '../google/oauth';
import { server } from '../testing/msw';
import { GMAIL_SEND_URL, GmailMailer } from './gmail-mailer';
import type { OutboundEmail } from './types';

const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

const email = (country: 'IN' | 'US', threadId?: string | null): OutboundEmail => ({
  mailboxId: country.toLowerCase(),
  from: 'ignored@elsewhere.example',
  to: country === 'IN' ? 'info@sharma-dental.example' : 'owner@austin-plumbing.example',
  subject: country === 'IN' ? 'शर्मा डेंटल: ₹ pricing' : 'Your booking page',
  text: 'Body\n\nReply "unsubscribe" and we will not contact you again.',
  headers: {
    'List-Unsubscribe': `<mailto:unsubscribe-${country.toLowerCase()}@mail.agency.example?subject=unsubscribe>`,
  },
  ...(threadId !== undefined ? { threadId } : {}),
});

function tokenHandler(tokens: string[]) {
  let n = 0;
  return http.post(GOOGLE_TOKEN_URL, () =>
    HttpResponse.json({ access_token: tokens[Math.min(n++, tokens.length - 1)], expires_in: 3600 }),
  );
}

function mailer(country: 'IN' | 'US') {
  const usage = new MemoryUsageTracker();
  const oauth = new GoogleOAuth({
    clientId: 'client.apps.googleusercontent.example',
    clientSecret: 'fake-secret',
    refreshToken: `fake-refresh-${country}`,
  });
  const from = `outreach-${country.toLowerCase()}@${country.toLowerCase()}.mail.agency.example`;
  return {
    usage,
    from,
    m: new GmailMailer({ mailboxId: country.toLowerCase(), from, oauth, usage }),
  };
}

function decodeRaw(raw: string): Buffer {
  expect(raw).toMatch(/^[A-Za-z0-9_-]+$/); // base64url, no padding
  return Buffer.from(raw, 'base64url');
}

describe('GmailMailer', () => {
  it('posts base64url MIME with a Bearer token and records gmail:send (US)', async () => {
    expect(GMAIL_SEND_URL).toBe(SEND_URL);
    const seen: { auth: string | null; body: { raw: string; threadId?: string } }[] = [];
    server.use(
      tokenHandler(['access-us-1']),
      http.post(SEND_URL, async ({ request }) => {
        seen.push({
          auth: request.headers.get('authorization'),
          body: (await request.json()) as { raw: string },
        });
        return HttpResponse.json({ id: 'gm-us-1', threadId: 'gt-us-1', labelIds: ['SENT'] });
      }),
    );
    const { m, usage, from } = mailer('US');
    expect(m.provider).toBe('gmail');
    const r = await m.send(email('US'));

    expect(seen).toHaveLength(1);
    expect(seen[0]!.auth).toBe('Bearer access-us-1');
    expect(seen[0]!.body).not.toHaveProperty('threadId');
    const parsed = await simpleParser(decodeRaw(seen[0]!.body.raw));
    expect(parsed.from?.text).toBe(from);
    expect(parsed.to && 'text' in parsed.to ? parsed.to.text : null).toBe(
      'owner@austin-plumbing.example',
    );
    expect(
      parsed.headerLines
        .find((l) => l.key === 'list-unsubscribe')
        ?.line.replace(/\r\n[ \t]+/g, ' '),
    ).toMatch(
      /^List-Unsubscribe: <mailto:unsubscribe-(in|us)@mail\.agency\.example\?subject=unsubscribe>$/,
    );
    expect(parsed.html).toBe(false);

    expect(r).toEqual({
      providerMsgId: 'gm-us-1',
      threadId: 'gt-us-1',
      rfcMessageId: parsed.messageId,
    });
    expect(r.rfcMessageId).toMatch(/^<[0-9a-f-]{36}@us\.mail\.agency\.example>$/);
    expect(usage.records).toEqual([
      expect.objectContaining({ provider: 'gmail', endpoint: 'send', units: 1 }),
    ]);
  });

  it('sends threadId for a follow-up and keeps non-ASCII intact (IN)', async () => {
    let body: { raw: string; threadId?: string } | null = null;
    server.use(
      tokenHandler(['access-in-1']),
      http.post(SEND_URL, async ({ request }) => {
        body = (await request.json()) as { raw: string; threadId?: string };
        return HttpResponse.json({ id: 'gm-in-2', threadId: 'gt-in-1' });
      }),
    );
    const { m } = mailer('IN');
    const r = await m.send({
      ...email('IN', 'gt-in-1'),
      inReplyTo: '<in1@in.mail.agency.example>',
      references: ['<in1@in.mail.agency.example>'],
    });
    expect(body!.threadId).toBe('gt-in-1');
    const parsed = await simpleParser(decodeRaw(body!.raw));
    expect(parsed.subject).toBe('शर्मा डेंटल: ₹ pricing');
    expect(parsed.inReplyTo).toBe('<in1@in.mail.agency.example>');
    expect(r).toMatchObject({ providerMsgId: 'gm-in-2', threadId: 'gt-in-1' });
  });

  it('on 401 refreshes the token once and retries', async () => {
    const auths: (string | null)[] = [];
    server.use(
      tokenHandler(['stale-token', 'fresh-token']),
      http.post(SEND_URL, ({ request }) => {
        const auth = request.headers.get('authorization');
        auths.push(auth);
        if (auth === 'Bearer stale-token') {
          return HttpResponse.json(
            { error: { code: 401, status: 'UNAUTHENTICATED' } },
            { status: 401 },
          );
        }
        return HttpResponse.json({ id: 'gm-us-3', threadId: 'gt-us-3' });
      }),
    );
    const { m, usage } = mailer('US');
    const r = await m.send(email('US'));
    expect(auths).toEqual(['Bearer stale-token', 'Bearer fresh-token']);
    expect(r.providerMsgId).toBe('gm-us-3');
    expect(usage.records).toHaveLength(1);
  });

  it('gives up after a second 401 and never puts the token in the error', async () => {
    let calls = 0;
    server.use(
      tokenHandler(['secret-access-a', 'secret-access-b']),
      http.post(SEND_URL, ({ request }) => {
        calls++;
        return HttpResponse.json(
          {
            error: {
              code: 401,
              status: 'UNAUTHENTICATED',
              message: `bad ${request.headers.get('authorization')}`,
            },
          },
          { status: 401 },
        );
      }),
    );
    const { m, usage } = mailer('IN');
    const err = (await m.send(email('IN')).catch((e: unknown) => e)) as Error;
    expect(calls).toBe(2);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain('401');
    const all = `${err.message} ${String(err.stack)} ${JSON.stringify(err)}`;
    expect(all).not.toContain('secret-access');
    expect(usage.records).toEqual([]);
  });

  it('throws on a non-401 error without retrying and without the token', async () => {
    let calls = 0;
    server.use(
      tokenHandler(['secret-access-c']),
      http.post(SEND_URL, () => {
        calls++;
        return HttpResponse.json(
          { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Invalid To header' } },
          { status: 400 },
        );
      }),
    );
    const { m } = mailer('US');
    const err = (await m.send(email('US')).catch((e: unknown) => e)) as Error;
    expect(calls).toBe(1);
    expect(err.message).toContain('HTTP 400');
    expect(err.message).toContain('INVALID_ARGUMENT');
    expect(err.message).not.toContain('secret-access');
  });

  it.each(['IN', 'US'] as const)(
    'does not throw on a 2xx without an id; falls back to the Message-ID (%s)',
    async (country) => {
      server.use(
        tokenHandler(['access-noid']),
        http.post(SEND_URL, () => HttpResponse.json({ labelIds: ['SENT'] })),
      );
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const { m, usage } = mailer(country);
        const r = await m.send(email(country));
        expect(r.rfcMessageId).toMatch(/^<[0-9a-f-]{36}@/);
        expect(r.providerMsgId).toBe(r.rfcMessageId);
        expect(r.threadId).toBeNull();
        expect(usage.records).toHaveLength(1);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]![0])).toContain(r.rfcMessageId);
      } finally {
        warn.mockRestore();
      }
    },
  );
});
