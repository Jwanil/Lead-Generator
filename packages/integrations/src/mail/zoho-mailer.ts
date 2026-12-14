import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import { MailerError, outboundMessageId, type MailerDelivered } from './errors';
import { buildMime } from './mime';
import type { Mailer } from './types';

/** Error codes nodemailer only raises before the message content is sent. */
const NOT_SENT_CODES = new Set([
  'EAUTH',
  'ENOAUTH',
  'EOAUTH2',
  'EDNS',
  'ETLS',
  'EREQUIRETLS',
  'EENVELOPE', // a refused MAIL FROM, RCPT TO or DATA command (before the content), or a bad envelope
  'ECONFIG',
  'EPROXY',
  'EMAXRECIPIENTS',
]);
/**
 * Socket error codes that only happen while connecting. EHOSTUNREACH and ENETUNREACH are not
 * here: an ICMP unreachable can also end an established socket after the content was sent,
 * so they fall through to the command check (final review I4).
 */
const CONNECT_ERRORS = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EADDRNOTAVAIL']);
/** nodemailer timeoutType values for timeouts before the session is set up. */
const SETUP_TIMEOUTS = new Set(['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT']);
/** SMTP commands that come before MAIL FROM. */
const SETUP_COMMANDS = /^(EHLO|HELO|LHLO|STARTTLS|RSET|AUTH\b)/;

/**
 * Whether a nodemailer SMTP error may have delivered the message. `no` only when the session
 * failed or was refused before the DATA content was sent: connection and TLS failures, auth
 * failures, setup timeouts, and refusals of MAIL FROM, RCPT TO or the DATA command. Anything
 * during or after the content (a reset, a socket timeout, a reply after the final dot), and
 * anything not recognised, is `unknown`.
 */
export function smtpDelivered(err: unknown): MailerDelivered {
  if (!(err instanceof Error)) return 'unknown';
  const x = err as Error & {
    code?: unknown;
    command?: unknown;
    originalCode?: unknown;
    timeoutType?: unknown;
  };
  const code = typeof x.code === 'string' ? x.code : '';
  const command = typeof x.command === 'string' ? x.command : '';
  if (NOT_SENT_CODES.has(code)) return 'no';
  if (code === 'EMESSAGE') return command === 'API' || command === 'MAIL FROM' ? 'no' : 'unknown';
  if (code === 'ETIMEDOUT') {
    return typeof x.timeoutType === 'string' && SETUP_TIMEOUTS.has(x.timeoutType)
      ? 'no'
      : 'unknown';
  }
  if (code === 'ESOCKET' || code === 'ECONNECTION') {
    if (typeof x.originalCode === 'string' && CONNECT_ERRORS.has(x.originalCode)) return 'no';
    return SETUP_COMMANDS.test(command) ? 'no' : 'unknown';
  }
  if (code === 'EPROTOCOL') return SETUP_COMMANDS.test(command) ? 'no' : 'unknown';
  return 'unknown';
}

/**
 * Sends over Zoho SMTP (implicit TLS on 465, STARTTLS otherwise) as the mailbox's own address.
 * The MIME is plain text from buildMime and is handed to nodemailer raw, so what is sent is
 * exactly what was built. SMTP has no thread ids: `threadId` is always null and replies thread
 * by In-Reply-To/References. A well-formed `Message-ID` header (see pinnedMessageId) is used as
 * the message's Message-ID. Failures throw MailerError, classified by smtpDelivered. Errors carry nodemailer's error code and SMTP response code only:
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
    let rfcMessageId: string;
    let raw: Buffer;
    let transport: Transporter;
    try {
      rfcMessageId = outboundMessageId(e, this.o.from);
      raw = await buildMime({ ...e, from: this.o.from }, { messageId: rfcMessageId });
      transport = this.smtp();
    } catch (err) {
      const kind = err instanceof Error ? err.name : 'Error';
      // The cause is not kept: it may quote addresses or config.
      throw new MailerError(
        `Zoho SMTP send failed for mailbox ${this.mailboxId}: not sent (${kind})`,
        { delivered: 'no' },
      );
    }
    try {
      await transport.sendMail({ envelope: { from: this.o.from, to: [e.to] }, raw });
    } catch (err) {
      const x = (err ?? {}) as { code?: unknown; responseCode?: unknown };
      const code = typeof x.code === 'string' ? x.code : 'ERROR';
      const smtp = typeof x.responseCode === 'number' ? ` (SMTP ${x.responseCode})` : '';
      // The caught error is not kept as the cause: SMTP error text can echo the server's
      // auth exchange, so only the error code and SMTP response code are passed on.
      throw new MailerError(`Zoho SMTP send failed for mailbox ${this.mailboxId}: ${code}${smtp}`, {
        delivered: smtpDelivered(err),
      });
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
