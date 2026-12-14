import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import type { UsageRecorder } from '@leadgen/core/usage';
import type { GoogleOAuth } from '../google/oauth';
import { MailerError, outboundMessageId } from './errors';
import { buildMime } from './mime';
import type { Mailer } from './types';

export const GMAIL_SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

/**
 * Sends through the Gmail API (`users.messages.send`, scope `gmail.send`) as the mailbox's
 * own address. The MIME is plain text from buildMime. A 401 invalidates the access token and
 * retries once. Failures throw MailerError: `delivered: 'no'` for a 4xx response (after the 401
 * retry) or when no request was made (message build, access token); `delivered: 'unknown'` for
 * a network error, a 5xx or any other non-2xx. A well-formed `Message-ID` header (see
 * pinnedMessageId) is used as the message's Message-ID. Errors carry the HTTP status and
 * Google's status code only: never the access token, the refresh token or the email body.
 *
 * Does not call assertSendable: the send worker does, immediately before send() (hard rule 1).
 */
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
    let rfcMessageId: string;
    let body: string;
    try {
      rfcMessageId = outboundMessageId(e, this.o.from);
      const mime = await buildMime({ ...e, from: this.o.from }, { messageId: rfcMessageId });
      body = JSON.stringify({
        raw: mime.toString('base64url'),
        ...(e.threadId ? { threadId: e.threadId } : {}),
      });
    } catch (err) {
      const kind = err instanceof Error ? err.name : 'Error';
      // The cause is not kept: it may quote addresses.
      throw new MailerError(
        `Gmail send failed for mailbox ${this.mailboxId}: could not build the message (${kind})`,
        { delivered: 'no' },
      );
    }

    let res = await this.post(body);
    if (res.status === 401) {
      await res.body?.cancel();
      this.o.oauth.invalidate();
      res = await this.post(body);
    }
    const json = (await res.json().catch(() => null)) as {
      id?: unknown;
      threadId?: unknown;
      error?: { status?: unknown };
    } | null;
    if (!res.ok) {
      const status = typeof json?.error?.status === 'string' ? ` (${json.error.status})` : '';
      // Only a 4xx says Gmail refused the request; a 5xx (or anything else) may follow an
      // accepted message, so it is not safe to send again.
      throw new MailerError(
        `Gmail send failed for mailbox ${this.mailboxId}: HTTP ${res.status}${status}`,
        { delivered: res.status >= 400 && res.status < 500 ? 'no' : 'unknown' },
      );
    }
    // A 2xx means Gmail accepted the message. Throwing here would let a worker retry send it
    // twice, so fall back to our own RFC Message-ID and log only that id.
    let providerMsgId = rfcMessageId;
    if (typeof json?.id === 'string') {
      providerMsgId = json.id;
    } else {
      console.warn(
        `Gmail send for mailbox ${this.mailboxId} returned 2xx without an id; using Message-ID ${rfcMessageId}`,
      );
    }
    try {
      await this.o.usage.record({ provider: 'gmail', endpoint: 'send', units: 1, costUsd: 0 });
    } catch {
      // Sent already: a usage-store failure must not turn a delivered email into an error.
      console.warn(
        `Gmail send for mailbox ${this.mailboxId}: usage record failed for Message-ID ${rfcMessageId}`,
      );
    }
    return {
      providerMsgId,
      threadId: typeof json?.threadId === 'string' ? json?.threadId : null,
      rfcMessageId,
    };
  }

  private async post(body: string): Promise<Response> {
    let token: string;
    try {
      token = await this.o.oauth.accessToken();
    } catch (err) {
      // No send request was made, so nothing can have been delivered. The OAuth error text is
      // already redacted of the refresh token and client secret.
      throw new MailerError(
        `Gmail send failed for mailbox ${this.mailboxId}: access token unavailable`,
        { delivered: 'no', cause: err },
      );
    }
    const fetchImpl = this.o.fetchImpl ?? fetch;
    try {
      return await fetchImpl(GMAIL_SEND_URL, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body,
      });
    } catch (err) {
      // No response: the request may have reached Gmail and been accepted, so delivery is
      // unknown. A fetch network error carries no request headers or body, so it is safe as
      // the cause.
      const kind = err instanceof Error ? err.name : 'Error';
      throw new MailerError(`Gmail send request failed for mailbox ${this.mailboxId}: ${kind}`, {
        delivered: 'unknown',
        cause: err,
      });
    }
  }
}
