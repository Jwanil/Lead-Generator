import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeMailboxPoller } from './fake-poller';
import type { FakeInboxFile } from './types';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fake-inbox-'));
  await mkdir(join(dir, 'mb1'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const file = (id: string, extra: Partial<FakeInboxFile> = {}): FakeInboxFile => ({
  id,
  from: 'buyer@shop.example',
  to: ['outreach@leadgen.example'],
  subject: 'Re: hello',
  text: 'Yes please',
  ...extra,
});
const put = (name: string, f: FakeInboxFile) =>
  writeFile(join(dir, 'mb1', name), JSON.stringify(f));

describe('FakeMailboxPoller', () => {
  it('returns files sorted by name and advances the cursor to the last name', async () => {
    await put('002-b.json', file('b', { inReplyTo: '<x@leadgen.example>' }));
    await put('001-a.json', file('a', { receivedAt: '2026-11-03T04:45:00.000Z' }));
    const p = new FakeMailboxPoller({ mailboxId: 'mb1', inboxDir: dir });
    const r = await p.poll(null);
    expect(r.messages.map((m) => m.providerMsgId)).toEqual(['a', 'b']);
    expect(r.cursor).toBe('002-b.json');
    expect(r.messages[0]!.threadId).toBeNull();
    expect(r.messages[0]!.receivedAt.toISOString()).toBe('2026-11-03T04:45:00.000Z');
    expect(r.messages[1]!.inReplyTo).toBe('<x@leadgen.example>');
    expect(r.messages[0]!.references).toEqual([]);
    expect(r.messages[0]!.feedbackReport).toBe(false);
    expect(r.messages[0]!.deliveryStatus).toBeNull();
  });

  it('returns only files after the cursor, and the same cursor when empty', async () => {
    await put('001-a.json', file('a'));
    await put('002-b.json', file('b'));
    const p = new FakeMailboxPoller({ mailboxId: 'mb1', inboxDir: dir });
    const r = await p.poll('001-a.json');
    expect(r.messages.map((m) => m.providerMsgId)).toEqual(['b']);
    const again = await p.poll(r.cursor);
    expect(again.messages).toEqual([]);
    expect(again.cursor).toBe('002-b.json');
  });

  it('delivers the same file id twice when two files share it (ingest dedupes)', async () => {
    await put('001-a.json', file('dup'));
    await put('002-a.json', file('dup'));
    const r = await new FakeMailboxPoller({ mailboxId: 'mb1', inboxDir: dir }).poll(null);
    expect(r.messages.map((m) => m.providerMsgId)).toEqual(['dup', 'dup']);
  });

  it('passes DSN and feedback fields through, for US and IN senders', async () => {
    await put(
      '001.json',
      file('bounce', {
        from: 'MAILER-DAEMON@mx.example',
        deliveryStatus: { action: 'failed', status: '5.1.1', finalRecipient: 'x@y.example' },
        headers: { 'Content-Type': 'multipart/report; report-type=delivery-status' },
      }),
    );
    await put('002.json', file('fb', { feedbackReport: true, from: 'रवि@दुकान.example' }));
    const r = await new FakeMailboxPoller({ mailboxId: 'mb1', inboxDir: dir }).poll(null);
    expect(r.messages[0]!.deliveryStatus?.status).toBe('5.1.1');
    expect(r.messages[0]!.headers['content-type']).toContain('delivery-status');
    expect(r.messages[1]!.feedbackReport).toBe(true);
  });

  it('ignores non-json files and a missing mailbox directory', async () => {
    await writeFile(join(dir, 'mb1', 'notes.txt'), 'x');
    const p = new FakeMailboxPoller({ mailboxId: 'mb1', inboxDir: dir });
    expect((await p.poll(null)).messages).toEqual([]);
    const q = new FakeMailboxPoller({ mailboxId: 'nobody', inboxDir: dir });
    expect(await q.poll('c')).toEqual({ messages: [], cursor: 'c' });
  });

  it('serves injected messages once when there is no inboxDir', async () => {
    const m = (await new FakeMailboxPoller({ mailboxId: 'mb1', inboxDir: dir }).poll(null))
      .messages;
    expect(m).toEqual([]);
    const injected = {
      providerMsgId: 'i1',
      threadId: null,
      rfcMessageId: null,
      inReplyTo: null,
      references: [],
      from: 'a@b.example',
      to: [],
      subject: 's',
      text: 't',
      headers: {},
      contentType: 'text/plain',
      receivedAt: new Date(0),
      deliveryStatus: null,
      feedbackReport: false,
    };
    const p = new FakeMailboxPoller({ mailboxId: 'mb1', inboxDir: null, messages: [injected] });
    const r = await p.poll(null);
    expect(r.messages).toEqual([injected]);
    expect((await p.poll(r.cursor)).messages).toEqual([]);
  });
});
