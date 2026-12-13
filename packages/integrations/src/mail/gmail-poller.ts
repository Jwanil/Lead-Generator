/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 16 implements this */
import type { InboundEmail } from '@leadgen/core/mail';
import type { UsageRecorder } from '@leadgen/core/usage';
import type { GoogleOAuth } from '../google/oauth';
import { NotImplementedError } from '../not-implemented';
import type { MailboxPoller } from './types';

export class GmailPoller implements MailboxPoller {
  readonly mailboxId: string;
  constructor(
    private readonly o: {
      mailboxId: string;
      oauth: GoogleOAuth;
      usage: UsageRecorder;
      fetchImpl?: typeof fetch;
    },
  ) {
    this.mailboxId = o.mailboxId;
  }
  async poll(cursor: string | null): Promise<{ messages: InboundEmail[]; cursor: string }> {
    throw new NotImplementedError('GmailPoller.poll');
  }
}
