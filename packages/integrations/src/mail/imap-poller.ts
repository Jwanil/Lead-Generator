import type { InboundEmail } from '@leadgen/core/mail';
import { ImapFlow } from 'imapflow';
import { parseRawEmail } from './parse';
import type { ImapLike, MailboxPoller } from './types';

/** After a UIDVALIDITY change (or on a first run) look back at most this many UIDs and days. */
const LOOKBACK_UIDS = 200;
const LOOKBACK_MS = 2 * 24 * 3600 * 1000;

/** Cursor is `"<uidValidity>:<lastUid>"`; providerMsgId is `"<uidValidity>:<uid>"`. */
export class ImapPoller implements MailboxPoller {
  readonly mailboxId: string;
  constructor(
    private readonly o: {
      mailboxId: string;
      host: string;
      port: number;
      user: string;
      password: string;
      clientFactory?: () => ImapLike;
    },
  ) {
    this.mailboxId = o.mailboxId;
  }

  async poll(cursor: string | null): Promise<{ messages: InboundEmail[]; cursor: string }> {
    const client = this.o.clientFactory ? this.o.clientFactory() : this.realClient();
    await client.connect();
    try {
      const box = await client.mailboxOpen('INBOX');
      const validity = box.uidValidity.toString();
      const prev = parseCursor(cursor);
      const reset = prev === null || prev.validity !== validity;
      const lastUid = reset ? null : prev.lastUid;
      const first = lastUid === null ? Math.max(1, box.uidNext - LOOKBACK_UIDS) : lastUid + 1;
      const cutoff = Date.now() - LOOKBACK_MS;

      const messages: InboundEmail[] = [];
      let maxUid = lastUid ?? 0;
      for await (const m of client.fetch(`${first}:*`, { uid: true, source: true })) {
        // `N:*` always returns the highest UID, even when it is below N.
        if (m.uid < first) continue;
        const email = await parseRawEmail(m.source, {
          providerMsgId: `${validity}:${m.uid}`,
          threadId: null,
        });
        maxUid = Math.max(maxUid, m.uid);
        if (lastUid === null && email.receivedAt.getTime() < cutoff) continue;
        messages.push(email);
      }
      if (lastUid === null && maxUid === 0) maxUid = Math.max(0, box.uidNext - 1);
      return { messages, cursor: `${validity}:${maxUid}` };
    } finally {
      await client.logout().catch(() => undefined);
    }
  }

  private realClient(): ImapLike {
    const flow = new ImapFlow({
      host: this.o.host,
      port: this.o.port,
      secure: this.o.port === 993,
      auth: { user: this.o.user, pass: this.o.password },
      logger: false,
    });
    return {
      connect: () => flow.connect(),
      mailboxOpen: async (path) => {
        const box = await flow.mailboxOpen(path);
        return { uidValidity: box.uidValidity, uidNext: box.uidNext };
      },
      fetch: (range, q) =>
        flow.fetch(range, q, { uid: true }) as AsyncIterable<{ uid: number; source: Buffer }>,
      logout: () => flow.logout(),
    };
  }
}

function parseCursor(c: string | null): { validity: string; lastUid: number } | null {
  if (c === null) return null;
  const m = /^(\d+):(\d+)$/.exec(c);
  return m ? { validity: m[1]!, lastUid: Number(m[2]) } : null;
}
