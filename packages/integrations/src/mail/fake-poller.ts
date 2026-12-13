/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 16 implements this */
import type { InboundEmail } from '@leadgen/core/mail';
import { NotImplementedError } from '../not-implemented';
import type { MailboxPoller } from './types';

export class FakeMailboxPoller implements MailboxPoller {
  readonly mailboxId: string;
  constructor(
    private readonly o: { mailboxId: string; inboxDir: string | null; messages?: InboundEmail[] },
  ) {
    this.mailboxId = o.mailboxId;
  }
  async poll(cursor: string | null): Promise<{ messages: InboundEmail[]; cursor: string }> {
    throw new NotImplementedError('FakeMailboxPoller.poll');
  }
}
