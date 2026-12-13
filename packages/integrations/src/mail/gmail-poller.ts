import type { InboundEmail } from '@leadgen/core/mail';
import type { UsageRecorder } from '@leadgen/core/usage';
import type { GoogleOAuth } from '../google/oauth';
import { parseRawEmail } from './parse';
import type { MailboxPoller } from './types';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
const RECOVERY_QUERY = 'newer_than:2d in:inbox';
const RECOVERY_MAX = 100;

class GmailHttpError extends Error {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super(`Gmail ${path} failed: HTTP ${status}`);
  }
}

/** Cursor is the Gmail historyId. An expired cursor (404) falls back to a bounded messages.list. */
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
    try {
      return await this.pollInner(cursor);
    } finally {
      await this.o.usage.record({ provider: 'gmail', endpoint: 'poll', units: 1, costUsd: 0 });
    }
  }

  private async pollInner(cursor: string | null) {
    if (cursor === null) return { messages: [], cursor: await this.profileHistoryId() };
    let refs: { id: string; threadId: string | null }[];
    let next: string;
    try {
      ({ refs, next } = await this.historySince(cursor));
    } catch (err) {
      if (!(err instanceof GmailHttpError) || err.status !== 404) throw err;
      refs = await this.recentRefs();
      next = await this.profileHistoryId();
    }
    const messages: InboundEmail[] = [];
    for (const ref of refs) {
      let m: { id: string; threadId?: string; raw: string };
      try {
        m = await this.get<{ id: string; threadId?: string; raw: string }>(
          `/messages/${encodeURIComponent(ref.id)}`,
          { format: 'raw' },
        );
      } catch (err) {
        // Added then deleted before the poll: history still lists it. Skip, keep polling.
        if (err instanceof GmailHttpError && err.status === 404) {
          console.warn(`gmail poll: message ${ref.id} not found (404), skipping`);
          continue;
        }
        throw err;
      }
      messages.push(
        await parseRawEmail(Buffer.from(m.raw, 'base64url'), {
          providerMsgId: m.id,
          threadId: m.threadId ?? ref.threadId,
        }),
      );
    }
    return { messages, cursor: next };
  }

  private async historySince(startHistoryId: string) {
    const seen = new Map<string, { id: string; threadId: string | null }>();
    let latest = startHistoryId;
    let pageToken: string | undefined;
    do {
      const page = await this.get<{
        historyId?: string;
        nextPageToken?: string;
        history?: { messagesAdded?: { message: { id: string; threadId?: string } }[] }[];
      }>('/history', {
        startHistoryId,
        historyTypes: 'messageAdded',
        labelId: 'INBOX',
        ...(pageToken ? { pageToken } : {}),
      });
      for (const h of page.history ?? []) {
        for (const a of h.messagesAdded ?? []) {
          if (!seen.has(a.message.id)) {
            seen.set(a.message.id, { id: a.message.id, threadId: a.message.threadId ?? null });
          }
        }
      }
      if (page.historyId) latest = page.historyId;
      pageToken = page.nextPageToken;
    } while (pageToken);
    return { refs: [...seen.values()], next: latest };
  }

  private async recentRefs() {
    const r = await this.get<{ messages?: { id: string; threadId?: string }[] }>('/messages', {
      q: RECOVERY_QUERY,
      maxResults: String(RECOVERY_MAX),
    });
    return (r.messages ?? [])
      .slice(0, RECOVERY_MAX)
      .map((m) => ({ id: m.id, threadId: m.threadId ?? null }));
  }

  private async profileHistoryId(): Promise<string> {
    const p = await this.get<{ historyId: string }>('/profile');
    return String(p.historyId);
  }

  private async get<T>(path: string, query: Record<string, string> = {}): Promise<T> {
    const fetchImpl = this.o.fetchImpl ?? fetch;
    const url = `${BASE}${path}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`;
    let res = await fetchImpl(url, await this.auth());
    if (res.status === 401) {
      this.o.oauth.invalidate();
      res = await fetchImpl(url, await this.auth());
    }
    if (!res.ok) throw new GmailHttpError(res.status, path);
    return (await res.json()) as T;
  }

  private async auth(): Promise<RequestInit> {
    return { headers: { authorization: `Bearer ${await this.o.oauth.accessToken()}` } };
  }
}
