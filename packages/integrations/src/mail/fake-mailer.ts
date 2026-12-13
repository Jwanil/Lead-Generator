/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 15 implements this */
import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import { NotImplementedError } from '../not-implemented';
import type { FakeOutboxFile, Mailer } from './types';

/** Does not call assertSendable: the send worker does, immediately before send(). */
export class FakeMailer implements Mailer {
  readonly provider = 'fake' as const;
  readonly mailboxId: string;
  readonly sent: FakeOutboxFile[] = [];
  /** outboxDir null = memory only */
  constructor(private readonly o: { mailboxId: string; outboxDir: string | null }) {
    this.mailboxId = o.mailboxId;
  }
  async send(e: OutboundEmail): Promise<SendResult> {
    throw new NotImplementedError('FakeMailer.send');
  }
}
