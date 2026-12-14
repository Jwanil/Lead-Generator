import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import { MailerError, outboundMessageId } from './errors';
import type { FakeOutboxFile, Mailer } from './types';

export {
  MailerError,
  mailerDelivered,
  outboundMessageId,
  pinnedMessageId,
  type MailerDelivered,
} from './errors';

/**
 * The default mailer (`MAILER=fake`): nothing leaves the machine. Each send is written to
 * `<outboxDir>/<mailboxId>/<timestamp>-<uuid>.json` as a FakeOutboxFile and kept in `sent`.
 *
 * A well-formed `Message-ID` header (see pinnedMessageId) is used as the rfcMessageId. A failure
 * to create the outbox folder is a MailerError with `delivered: 'no'`; a failure while writing
 * the file is `delivered: 'unknown'` (a partial file may exist).
 *
 * Does not call assertSendable: the send worker does, immediately before send() (hard rule 1).
 */
export class FakeMailer implements Mailer {
  readonly provider = 'fake' as const;
  readonly mailboxId: string;
  readonly sent: FakeOutboxFile[] = [];
  /** Last file timestamp, kept strictly increasing so file names sort in send order. */
  private lastMs = 0;

  /** outboxDir null = memory only */
  constructor(private readonly o: { mailboxId: string; outboxDir: string | null }) {
    this.mailboxId = o.mailboxId;
  }

  async send(e: OutboundEmail): Promise<SendResult> {
    const id = randomUUID();
    const ms = Math.max(Date.now(), this.lastMs + 1);
    this.lastMs = ms;
    const sentAt = new Date(ms).toISOString();
    const result: SendResult = {
      providerMsgId: `fake-${id}`,
      threadId: e.threadId ?? `fake-thread-${id}`,
      rfcMessageId: outboundMessageId(e, e.from),
    };
    const file: FakeOutboxFile = { mailboxId: this.mailboxId, sentAt, email: e, result };
    if (this.o.outboxDir !== null) {
      const dir = join(this.o.outboxDir, this.mailboxId);
      await mkdir(dir, { recursive: true }).catch((err: unknown) => {
        throw new MailerError(`Fake outbox folder unavailable for mailbox ${this.mailboxId}`, {
          delivered: 'no',
          cause: err,
        });
      });
      const name = `${sentAt.replace(/[:.]/g, '-')}-${id}.json`;
      await writeFile(join(dir, name), JSON.stringify(file, null, 2) + '\n', 'utf8').catch(
        (err: unknown) => {
          throw new MailerError(`Fake outbox write failed for mailbox ${this.mailboxId}`, {
            delivered: 'unknown',
            cause: err,
          });
        },
      );
    }
    this.sent.push(file);
    return result;
  }
}
