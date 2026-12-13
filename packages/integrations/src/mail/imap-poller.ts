/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 16 implements this */
import type { InboundEmail } from '@leadgen/core/mail';
import { NotImplementedError } from '../not-implemented';
import type { ImapLike, MailboxPoller } from './types';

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
    throw new NotImplementedError('ImapPoller.poll');
  }
}
