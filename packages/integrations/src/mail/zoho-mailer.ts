import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import { buildMime, newMessageId } from './mime';
import type { Mailer } from './types';

/**
 * Sends over Zoho SMTP (implicit TLS on 465, STARTTLS otherwise) as the mailbox's own address.
 * The MIME is plain text from buildMime and is handed to nodemailer raw, so what is sent is
 * exactly what was built. SMTP has no thread ids: `threadId` is always null and replies thread
 * by In-Reply-To/References. Errors carry nodemailer's error code and SMTP response code only:
 * never the app password or the email body. Tests inject a stream transport (no socket).
 *
 * Does not call assertSendable: the send worker does, immediately before send() (hard rule 1).
 */
export class ZohoMailer implements Mailer {
  readonly provider = 'zoho' as const;
  readonly mailboxId: string;
  private transport: Transporter | null;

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
    this.transport = o.transport ?? null;
  }

  async send(e: OutboundEmail): Promise<SendResult> {
    const rfcMessageId = newMessageId(this.o.from);
    const raw = await buildMime({ ...e, from: this.o.from }, { messageId: rfcMessageId });
    try {
      await this.smtp().sendMail({ envelope: { from: this.o.from, to: [e.to] }, raw });
    } catch (err) {
      const x = (err ?? {}) as { code?: unknown; responseCode?: unknown };
      const code = typeof x.code === 'string' ? x.code : 'ERROR';
      const smtp = typeof x.responseCode === 'number' ? ` (SMTP ${x.responseCode})` : '';
      // The caught error is not kept as the cause: SMTP error text can echo the server's
      // auth exchange, so only the error code and SMTP response code are passed on.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(`Zoho SMTP send failed for mailbox ${this.mailboxId}: ${code}${smtp}`);
    }
    return { providerMsgId: rfcMessageId, threadId: null, rfcMessageId };
  }

  /** Created on first send, so constructing a ZohoMailer never opens a connection. */
  private smtp(): Transporter {
    this.transport ??= nodemailer.createTransport({
      host: this.o.host,
      port: this.o.port,
      secure: this.o.port === 465,
      requireTLS: this.o.port !== 465,
      auth: { user: this.o.user, pass: this.o.password },
      logger: false,
      debug: false,
    });
    return this.transport;
  }
}
