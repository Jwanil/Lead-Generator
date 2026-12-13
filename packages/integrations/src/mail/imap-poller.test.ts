import { describe, expect, it } from 'vitest';
import type { ImapLike } from './types';
import { ImapPoller } from './imap-poller';

const raw = (n: number) =>
  Buffer.from(
    `${n === 400 ? 'Date: Mon, 01 Jan 2024 00:00:00 +0000\r\n' : ''}From: a${n}@shop.example\r\nTo: me@leadgen.example\r\nSubject: m${n}\r\nMessage-ID: <m${n}@shop.example>\r\n\r\nbody ${n}`,
  );

function fake(o: { uidValidity: bigint; uidNext: number; uids: number[] }) {
  const calls: { range?: string; opened?: string; loggedOut: boolean } = { loggedOut: false };
  const client: ImapLike = {
    connect: async () => {},
    mailboxOpen: async (path) => {
      calls.opened = path;
      return { uidValidity: o.uidValidity, uidNext: o.uidNext };
    },
    fetch: (range) => {
      calls.range = range;
      const [a, b] = range.split(':');
      const lo = Number(a);
      const hi = b === '*' ? Infinity : Number(b);
      // IMAP quirk: "N:*" always returns at least the highest UID, even if below N.
      let hit = o.uids.filter((u) => u >= lo && u <= hi);
      if (hit.length === 0 && b === '*' && o.uids.length > 0) hit = [Math.max(...o.uids)];
      return (async function* () {
        for (const uid of hit) yield { uid, source: raw(uid) };
      })();
    },
    logout: async () => {
      calls.loggedOut = true;
    },
  };
  return { client, calls };
}

const mk = (client: ImapLike) =>
  new ImapPoller({
    mailboxId: 'mb1',
    host: 'imap.example',
    port: 993,
    user: 'u',
    password: 'p',
    clientFactory: () => client,
  });

describe('ImapPoller', () => {
  it('fetches lastUid+1:* from INBOX and advances the cursor', async () => {
    const { client, calls } = fake({ uidValidity: 7n, uidNext: 13, uids: [10, 11, 12] });
    const r = await mk(client).poll('7:10');
    expect(calls.opened).toBe('INBOX');
    expect(calls.range).toBe('11:*');
    expect(r.messages.map((m) => m.providerMsgId)).toEqual(['7:11', '7:12']);
    expect(r.messages[0]!.subject).toBe('m11');
    expect(r.cursor).toBe('7:12');
    expect(calls.loggedOut).toBe(true);
  });

  it('drops the phantom last message that N:* returns when nothing is new', async () => {
    const { client } = fake({ uidValidity: 7n, uidNext: 11, uids: [10] });
    const r = await mk(client).poll('7:10');
    expect(r.messages).toEqual([]);
    expect(r.cursor).toBe('7:10');
  });

  it('on UIDVALIDITY change fetches from uidNext-200 and resets the cursor', async () => {
    const { client, calls } = fake({ uidValidity: 9n, uidNext: 501, uids: [250, 400, 500] });
    const r = await mk(client).poll('7:10');
    expect(calls.range).toBe('301:*');
    expect(r.messages.map((m) => m.providerMsgId)).toEqual(['9:500']); // 9:400 is older than 2 days
    expect(r.cursor).toBe('9:500');
  });

  it('with no cursor behaves like a first run (bounded lookback)', async () => {
    const { client, calls } = fake({ uidValidity: 3n, uidNext: 50, uids: [48, 49] });
    const r = await mk(client).poll(null);
    expect(calls.range).toBe('1:*');
    expect(r.cursor).toBe('3:49');
  });

  it('empty mailbox returns the same cursor, or uidValidity:0 without one', async () => {
    const a = fake({ uidValidity: 7n, uidNext: 1, uids: [] });
    expect(await mk(a.client).poll('7:0')).toEqual({ messages: [], cursor: '7:0' });
    const b = fake({ uidValidity: 7n, uidNext: 1, uids: [] });
    expect((await mk(b.client).poll(null)).cursor).toBe('7:0');
  });

  it('logs out even when fetch fails', async () => {
    const { client, calls } = fake({ uidValidity: 7n, uidNext: 5, uids: [] });
    client.fetch = () => {
      throw new Error('boom');
    };
    await expect(mk(client).poll('7:1')).rejects.toThrow('boom');
    expect(calls.loggedOut).toBe(true);
  });
});
