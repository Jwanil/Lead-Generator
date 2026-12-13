/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 15 implements this */
import type { Transporter } from 'nodemailer';
import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import { NotImplementedError } from '../not-implemented';
import type { Mailer } from './types';

/** Does not call assertSendable: the send worker does, immediately before send(). */
export class ZohoMailer implements Mailer {
  readonly provider = 'zoho' as const;
  readonly mailboxId: string;
  constructor(
    private readonly o: {
      mailboxId: string;
      from: string;
      host: string;
      port: number;
      user: string;
      password: string;
      transport?: Transporter;
    },
  ) {
    this.mailboxId = o.mailboxId;
  }
  async send(e: OutboundEmail): Promise<SendResult> {
    throw new NotImplementedError('ZohoMailer.send');
  }
}
