import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { InboundEmail } from '@leadgen/core/mail';
import type { FakeInboxFile, MailboxPoller } from './types';

const INJECTED_CURSOR = 'injected';

/**
 * Reads `<inboxDir>/<mailboxId>/*.json` (FakeInboxFile), sorted by file name. The cursor is the
 * last file name processed. Two files sharing an `id` yield two InboundEmails with the same
 * providerMsgId: the ingest worker dedupes. With no inboxDir, the injected `messages` are
 * returned once.
 */
export class FakeMailboxPoller implements MailboxPoller {
  readonly mailboxId: string;
  constructor(
    private readonly o: { mailboxId: string; inboxDir: string | null; messages?: InboundEmail[] },
  ) {
    this.mailboxId = o.mailboxId;
  }

  async poll(cursor: string | null): Promise<{ messages: InboundEmail[]; cursor: string }> {
    if (this.o.inboxDir === null) {
      if (cursor === null)
        return { messages: [...(this.o.messages ?? [])], cursor: INJECTED_CURSOR };
      return { messages: [], cursor };
    }
    const dir = join(this.o.inboxDir, this.o.mailboxId);
    let names: string[];
    try {
      names = await readdir(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return { messages: [], cursor: cursor ?? '' };
      }
      throw err;
    }
    const fresh = names
      .filter((n) => n.endsWith('.json') && (cursor === null || n > cursor))
      .sort();
    const messages: InboundEmail[] = [];
    for (const name of fresh) {
      const file = JSON.parse(await readFile(join(dir, name), 'utf8')) as FakeInboxFile;
      messages.push(toInbound(file));
    }
    return { messages, cursor: fresh.at(-1) ?? cursor ?? '' };
  }
}

function toInbound(f: FakeInboxFile): InboundEmail {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(f.headers ?? {})) headers[k.toLowerCase()] = v;
  return {
    providerMsgId: f.id,
    threadId: null,
    rfcMessageId: headers['message-id'] ?? null,
    inReplyTo: f.inReplyTo ?? null,
    references: f.references ?? [],
    from: f.from,
    to: f.to,
    subject: f.subject,
    text: f.text,
    headers,
    contentType: headers['content-type'] ?? 'text/plain',
    receivedAt: f.receivedAt ? new Date(f.receivedAt) : new Date(),
    deliveryStatus: f.deliveryStatus ?? null,
    feedbackReport: f.feedbackReport ?? false,
  };
}
