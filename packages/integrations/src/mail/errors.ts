import type { OutboundEmail } from '@leadgen/core/mail';
import { newMessageId } from './mime';

/**
 * Whether a failed Mailer.send() may still have delivered the email:
 * - `no`: the provider definitely did not accept it (nothing was sent, or it was rejected
 *   before the message content was handed over). Sending again cannot duplicate it.
 * - `unknown`: it may have been accepted (a network error, a timeout or a reset after the
 *   content was sent, a 5xx from an HTTP API). Sending again could reach the recipient twice.
 */
export type MailerDelivered = 'no' | 'unknown';

/**
 * The error every Mailer.send() throws. The message carries provider codes only: never an
 * address, a token, a password or the email body. Anything else a mailer throws is treated as
 * `delivered: 'unknown'` (see mailerDelivered).
 */
export class MailerError extends Error {
  readonly delivered: MailerDelivered;

  constructor(message: string, o: { delivered: MailerDelivered; cause?: unknown }) {
    super(message, o.cause === undefined ? undefined : { cause: o.cause });
    this.name = 'MailerError';
    this.delivered = o.delivered;
  }
}

/** `no` only for a MailerError that says so; anything else (including non-errors) is `unknown`. */
export function mailerDelivered(err: unknown): MailerDelivered {
  return err instanceof MailerError && err.delivered === 'no' ? 'no' : 'unknown';
}

const MESSAGE_ID = /^<[A-Za-z0-9._-]+@[a-z0-9.-]+\.[a-z0-9-]+>$/;

/**
 * A stable RFC Message-ID `<key@sending-domain>` (domain lower-cased from the from address),
 * so every attempt to send the same email carries the same id. Null when the key has
 * characters outside `[A-Za-z0-9._-]` or the from address has no valid domain.
 */
export function pinnedMessageId(key: string, fromAddress: string): string | null {
  if (!/^[A-Za-z0-9._-]+$/.test(key)) return null;
  const addr = /<([^>]+)>/.exec(fromAddress)?.[1] ?? fromAddress;
  const at = addr.lastIndexOf('@');
  if (at < 0) return null;
  const id = `<${key}@${addr
    .slice(at + 1)
    .trim()
    .toLowerCase()}>`;
  return MESSAGE_ID.test(id) ? id : null;
}

/**
 * The Message-ID to send with: a well-formed `Message-ID` entry of `e.headers`
 * (case-insensitive, as set by the send worker from pinnedMessageId) or a fresh one.
 */
export function outboundMessageId(e: OutboundEmail, fromAddress: string): string {
  const pinned = Object.entries(e.headers).find(([k]) => k.trim().toLowerCase() === 'message-id');
  const v = pinned?.[1].trim();
  return v && MESSAGE_ID.test(v) ? v : newMessageId(fromAddress);
}
