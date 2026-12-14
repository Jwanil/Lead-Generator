import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeMailer, MailerError, mailerDelivered, pinnedMessageId } from './fake-mailer';
import type { FakeOutboxFile, OutboundEmail } from './types';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const email = (country: 'IN' | 'US', threadId?: string | null): OutboundEmail => ({
  mailboxId: country.toLowerCase(),
  from: `outreach-${country.toLowerCase()}@mail.agency.example`,
  to: country === 'IN' ? 'info@sharma-dental.example' : 'owner@austin-plumbing.example',
  subject: country === 'IN' ? 'शर्मा डेंटल: ₹ pricing' : 'Your booking page',
  text: 'Body\n\nReply "unsubscribe" and we will not contact you again.',
  headers: {
    'List-Unsubscribe': `<mailto:unsubscribe-${country.toLowerCase()}@mail.agency.example?subject=unsubscribe>`,
  },
  ...(threadId !== undefined ? { threadId } : {}),
});

describe('FakeMailer', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fake-outbox-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes <outboxDir>/<mailboxId>/<timestamp>-<uuid>.json and pushes to sent (US)', async () => {
    const m = new FakeMailer({ mailboxId: 'us', outboxDir: dir });
    expect(m.provider).toBe('fake');
    const e = email('US');
    const r = await m.send(e);
    expect(r.providerMsgId).toMatch(new RegExp(`^fake-${UUID}$`));
    expect(r.threadId).toMatch(new RegExp(`^fake-thread-${UUID}$`));
    expect(r.rfcMessageId).toMatch(new RegExp(`^<${UUID}@mail\\.agency\\.example>$`));

    const files = readdirSync(join(dir, 'us'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(new RegExp(`^\\d{4}-\\d{2}-\\d{2}T[\\d-]+Z-${UUID}\\.json$`));
    const file = JSON.parse(readFileSync(join(dir, 'us', files[0]!), 'utf8')) as FakeOutboxFile;
    expect(file).toEqual({ mailboxId: 'us', sentAt: expect.any(String), email: e, result: r });
    expect(Number.isNaN(Date.parse(file.sentAt))).toBe(false);
    expect(m.sent).toEqual([file]);
  });

  it('keeps the given thread id and keeps non-ASCII intact (IN)', async () => {
    const m = new FakeMailer({ mailboxId: 'in', outboxDir: dir });
    const r = await m.send(email('IN', 'thread-in-1'));
    expect(r.threadId).toBe('thread-in-1');
    const [f] = readdirSync(join(dir, 'in'));
    const file = JSON.parse(readFileSync(join(dir, 'in', f!), 'utf8')) as FakeOutboxFile;
    expect(file.email.subject).toBe('शर्मा डेंटल: ₹ pricing');
    expect(file.result.threadId).toBe('thread-in-1');
  });

  it('file names sort in send order', async () => {
    const m = new FakeMailer({ mailboxId: 'in', outboxDir: dir });
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await m.send(email('IN'))).providerMsgId);
    const files = readdirSync(join(dir, 'in')).sort();
    const read = files.map(
      (f) => (JSON.parse(readFileSync(join(dir, 'in', f), 'utf8')) as FakeOutboxFile).result,
    );
    expect(read.map((r) => r.providerMsgId)).toEqual(ids);
  });

  it('keeps messages in memory only when outboxDir is null', async () => {
    const m = new FakeMailer({ mailboxId: 'us', outboxDir: null });
    await m.send(email('US', null));
    await m.send(email('US'));
    expect(m.sent).toHaveLength(2);
    expect(m.sent[0]!.result.threadId).toMatch(/^fake-thread-/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it.each(['IN', 'US'] as const)(
    'uses a pinned Message-ID header as the rfcMessageId (%s)',
    async (country) => {
      const cc = country.toLowerCase();
      const m = new FakeMailer({ mailboxId: cc, outboxDir: null });
      const id = pinnedMessageId(`draft-${cc}-1`, `outreach-${cc}@mail.agency.example`)!;
      expect(id).toBe(`<draft-${cc}-1@mail.agency.example>`);
      const a = await m.send({
        ...email(country),
        headers: { ...email(country).headers, 'Message-ID': id },
      });
      const b = await m.send({
        ...email(country),
        headers: { ...email(country).headers, 'message-id': id },
      });
      expect(a.rfcMessageId).toBe(id);
      expect(b.rfcMessageId).toBe(id);
      // A malformed pin is ignored and a fresh id is generated.
      const c = await m.send({ ...email(country), headers: { 'Message-ID': 'not an id' } });
      expect(c.rfcMessageId).toMatch(new RegExp(`^<${UUID}@mail\\.agency\\.example>$`));
    },
  );

  it.each(['IN', 'US'] as const)(
    'a failed outbox write is a MailerError with delivered "no" (%s)',
    async (country) => {
      const cc = country.toLowerCase();
      // A file where the outbox directory should be: mkdir fails, nothing is written.
      writeFileSync(join(dir, 'blocked'), 'x');
      const m = new FakeMailer({ mailboxId: cc, outboxDir: join(dir, 'blocked') });
      const err = await m.send(email(country)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MailerError);
      expect((err as MailerError).delivered).toBe('no');
      expect(String((err as Error).message)).not.toContain('@');
      expect(m.sent).toEqual([]);
    },
  );
});

describe('MailerError', () => {
  it('carries delivered and is an Error', () => {
    const no = new MailerError('rejected', { delivered: 'no' });
    const unknown = new MailerError('timed out', { delivered: 'unknown', cause: new Error('x') });
    expect(no).toBeInstanceOf(Error);
    expect(no.name).toBe('MailerError');
    expect(no.delivered).toBe('no');
    expect(unknown.delivered).toBe('unknown');
    expect(unknown.cause).toBeInstanceOf(Error);
  });

  it('mailerDelivered: MailerError keeps its value; anything else is "unknown"', () => {
    expect(mailerDelivered(new MailerError('a', { delivered: 'no' }))).toBe('no');
    expect(mailerDelivered(new MailerError('b', { delivered: 'unknown' }))).toBe('unknown');
    expect(mailerDelivered(new Error('connection reset'))).toBe('unknown');
    expect(mailerDelivered(Object.assign(new Error('x'), { delivered: 'no' }))).toBe('unknown');
    expect(mailerDelivered('boom')).toBe('unknown');
    expect(mailerDelivered(undefined)).toBe('unknown');
  });

  it('pinnedMessageId: <key@sending-domain>, null when the from address has no domain', () => {
    expect(pinnedMessageId('draft-1', 'Outreach <Outreach-US@US.Mail.Agency.example>')).toBe(
      '<draft-1@us.mail.agency.example>',
    );
    expect(pinnedMessageId('draft-1', 'no-domain')).toBeNull();
    expect(pinnedMessageId('bad key', 'a@b.example')).toBeNull();
  });
});
