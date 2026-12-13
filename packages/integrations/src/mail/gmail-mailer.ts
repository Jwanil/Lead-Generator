/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 15 implements this */
import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import type { UsageRecorder } from '@leadgen/core/usage';
import type { GoogleOAuth } from '../google/oauth';
import { NotImplementedError } from '../not-implemented';
import type { Mailer } from './types';

/** Does not call assertSendable: the send worker does, immediately before send(). */
export class GmailMailer implements Mailer {
  readonly provider = 'gmail' as const;
  readonly mailboxId: string;
  constructor(
    private readonly o: {
      mailboxId: string;
      from: string;
      oauth: GoogleOAuth;
      usage: UsageRecorder;
      fetchImpl?: typeof fetch;
    },
  ) {
    this.mailboxId = o.mailboxId;
  }
  async send(e: OutboundEmail): Promise<SendResult> {
    throw new NotImplementedError('GmailMailer.send');
  }
}
