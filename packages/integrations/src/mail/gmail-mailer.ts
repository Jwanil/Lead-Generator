import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import type { UsageRecorder } from '@leadgen/core/usage';
import type { GoogleOAuth } from '../google/oauth';
import { buildMime, newMessageId } from './mime';
import type { Mailer } from './types';

export const GMAIL_SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

/**
 * Sends through the Gmail API (`users.messages.send`, scope `gmail.send`) as the mailbox's
 * own address. The MIME is plain text from buildMime. A 401 invalidates the access token and
 * retries once. Errors carry the HTTP status and Google's status code only: never the access
 * token, the refresh token or the email body.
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
    const rfcMessageId = newMessageId(this.o.from);
    const mime = await buildMime({ ...e, from: this.o.from }, { messageId: rfcMessageId });
    const body = JSON.stringify({
      raw: mime.toString('base64url'),
      ...(e.threadId ? { threadId: e.threadId } : {}),
    });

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
      throw new Error(
        `Gmail send failed for mailbox ${this.mailboxId}: HTTP ${res.status}${status}`,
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
    await this.o.usage.record({ provider: 'gmail', endpoint: 'send', units: 1, costUsd: 0 });
    return {
      providerMsgId,
      threadId: typeof json?.threadId === 'string' ? json?.threadId : null,
      rfcMessageId,
    };
  }

  private async post(body: string): Promise<Response> {
    const token = await this.o.oauth.accessToken();
    const fetchImpl = this.o.fetchImpl ?? fetch;
    try {
      return await fetchImpl(GMAIL_SEND_URL, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body,
      });
    } catch (err) {
      // A fetch network error carries no request headers or body, so it is safe as the cause.
      const kind = err instanceof Error ? err.name : 'Error';
      throw new Error(`Gmail send request failed for mailbox ${this.mailboxId}: ${kind}`, {
        cause: err,
      });
    }
  }
}
