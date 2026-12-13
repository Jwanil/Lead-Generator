import type { InboundEmail, OutboundEmail, SendResult } from '@leadgen/core/mail';

export type { InboundEmail, OutboundEmail, SendResult } from '@leadgen/core/mail';

/**
 * Sends one email. Mailers never call assertSendable themselves: the send worker
 * (apps/worker/src/processors/send.ts) calls it immediately before Mailer.send (hard rule 1).
 */
export interface Mailer {
  readonly provider: 'fake' | 'gmail' | 'zoho';
  readonly mailboxId: string;
  send(e: OutboundEmail): Promise<SendResult>;
}

export interface MailboxPoller {
  readonly mailboxId: string;
  poll(cursor: string | null): Promise<{ messages: InboundEmail[]; cursor: string }>;
}

/** `<outboxDir>/<mailboxId>/<timestamp>-<uuid>.json`, written by FakeMailer. */
export interface FakeOutboxFile {
  mailboxId: string;
  sentAt: string;
  email: OutboundEmail;
  result: SendResult;
}

/** `<inboxDir>/<mailboxId>/<name>.json`, read by FakeMailboxPoller (sorted by file name). */
export interface FakeInboxFile {
  id: string;
  from: string;
  to: string[];
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
  headers?: Record<string, string>;
  deliveryStatus?: InboundEmail['deliveryStatus'];
  feedbackReport?: boolean;
  receivedAt?: string;
}

/** The subset of imapflow's ImapFlow that ImapPoller uses (injected in tests). */
export interface ImapLike {
  connect(): Promise<void>;
  mailboxOpen(path: string): Promise<{ uidValidity: bigint; uidNext: number }>;
  fetch(
    range: string,
    q: { uid: true; source: true },
  ): AsyncIterable<{ uid: number; source: Buffer }>;
  logout(): Promise<void>;
}
