// Database side of the send worker (apps/worker/src/processors/send.ts). The worker locks the
// draft, serialises cap checks per mailbox, claims the draft as `sending`, sends, and records
// the outbound message. Nothing here sends mail or judges sendability: that is the gate's job.
import { and, asc, eq, ne, notExists, sql } from 'drizzle-orm';
import type { DraftKind, DraftStatus } from '@leadgen/core/domain';
import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import { activity, company, contact, draft, lead, mailbox, message } from '../schema';
import type { DbOrTx } from './activity';

export interface SendableDraft {
  id: string;
  leadId: string;
  contactId: string;
  kind: DraftKind;
  status: DraftStatus;
  subject: string;
  body: string;
  model: string | null;
  provider: string | null;
  promptVersion: string | null;
  followUpNumber: number | null;
  contactEmail: string;
  emailSourceUrl: string | null;
  country: string;
  /** The inbound message a reply answers (reply drafts). */
  replyTo: { rfcMessageId: string | null; threadId: string | null; references: string[] } | null;
  /** The lead's first outbound first-touch message (follow-ups thread on it). */
  firstTouch: { rfcMessageId: string | null; threadId: string | null } | null;
}

/**
 * SELECT … FOR UPDATE on the draft row (held until the caller's transaction ends), with the
 * contact, country and threading facts the send needs. null when the draft does not exist or
 * has no contact (a draft without a contact can never be sent).
 */
export async function lockDraftForSend(tx: DbOrTx, draftId: string): Promise<SendableDraft | null> {
  const [row] = await tx
    .select({
      draft,
      contactEmail: contact.email,
      emailSourceUrl: contact.emailSourceUrl,
      country: company.country,
    })
    .from(draft)
    .innerJoin(lead, eq(draft.leadId, lead.id))
    .innerJoin(company, eq(lead.companyId, company.id))
    .leftJoin(contact, eq(draft.contactId, contact.id))
    .where(eq(draft.id, draftId))
    .for('update', { of: draft });
  if (!row || !row.draft.contactId || row.contactEmail === null) return null;
  const d = row.draft;

  let replyTo: SendableDraft['replyTo'] = null;
  if (d.inReplyToMessageId) {
    const [m] = await tx
      .select({
        rfcMessageId: message.rfcMessageId,
        threadId: message.threadId,
        references: message.references,
      })
      .from(message)
      .where(eq(message.id, d.inReplyToMessageId))
      .limit(1);
    if (m) replyTo = m;
  }

  const [ft] = await tx
    .select({ rfcMessageId: message.rfcMessageId, threadId: message.threadId })
    .from(message)
    .innerJoin(draft, eq(message.draftId, draft.id))
    .where(
      and(
        eq(message.leadId, d.leadId),
        eq(message.direction, 'out'),
        eq(draft.kind, 'first_touch'),
      ),
    )
    .orderBy(asc(message.sentAt))
    .limit(1);

  return {
    id: d.id,
    leadId: d.leadId,
    contactId: d.contactId!,
    kind: d.kind,
    status: d.status,
    subject: d.subject,
    body: d.body,
    model: d.model,
    provider: d.provider,
    promptVersion: d.promptVersion,
    followUpNumber: d.followUpNumber,
    contactEmail: row.contactEmail,
    emailSourceUrl: row.emailSourceUrl,
    country: row.country,
    replyTo,
    firstTouch: ft ?? null,
  };
}

export async function markDraftStatus(
  db: DbOrTx,
  draftId: string,
  status: 'approved' | 'sending' | 'sent',
): Promise<void> {
  await db
    .update(draft)
    .set({ status, updatedAt: sql`now()` })
    .where(eq(draft.id, draftId));
}

/**
 * Serialises the cap check and claim per mailbox: takes a transaction-scoped advisory lock on
 * the mailbox loadSendContext will pick for `country` (the first mailbox of that country by
 * id, the same rule). Returns the locked mailbox id, or null when the country has none (the
 * gate then blocks with no_mailbox). The lock is released when the transaction ends, by which
 * time the draft is `sending` and counted by inFlightSendCounts.
 */
export async function lockMailboxSendSlot(tx: DbOrTx, country: string): Promise<string | null> {
  const [mb] = await tx
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(eq(mailbox.country, country))
    .orderBy(mailbox.id)
    .limit(1);
  if (!mb) return null;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'leadgen.send.mailbox.' + mb.id}))`);
  return mb.id;
}

/**
 * Sends claimed (`sending`) but not yet recorded as a message, other than `draftId`, counted
 * the way loadSendContext counts messages: new contacts on the same mailbox (same country),
 * the same country, the same campaign, the same recipient domain. A draft stuck in `sending`
 * keeps counting until an admin resolves it (fails closed).
 */
export async function inFlightSendCounts(
  db: DbOrTx,
  draftId: string,
): Promise<{
  mailboxNewContacts: number;
  country: number;
  campaign: number;
  domain: number;
}> {
  const [self] = await db
    .select({ country: company.country, campaignId: lead.campaignId, email: contact.email })
    .from(draft)
    .innerJoin(lead, eq(draft.leadId, lead.id))
    .innerJoin(company, eq(lead.companyId, company.id))
    .leftJoin(contact, eq(draft.contactId, contact.id))
    .where(eq(draft.id, draftId))
    .limit(1);
  if (!self) return { mailboxNewContacts: 0, country: 0, campaign: 0, domain: 0 };
  const email = (self.email ?? '').trim().toLowerCase();
  const domain = email.includes('@') ? email.slice(email.lastIndexOf('@') + 1) : '';
  const contactDomain = sql`lower(substring(trim(${contact.email}) from '[^@]*$'))`;

  const [row] = await db
    .select({
      mailboxNewContacts: sql<number>`count(*) filter (where ${company.country} = ${self.country} and ${draft.kind} = 'first_touch')::int`,
      country: sql<number>`count(*) filter (where ${company.country} = ${self.country})::int`,
      campaign: self.campaignId
        ? sql<number>`count(*) filter (where ${lead.campaignId} = ${self.campaignId})::int`
        : sql<number>`0`,
      domain: domain
        ? sql<number>`count(*) filter (where ${contactDomain} = ${domain})::int`
        : sql<number>`0`,
    })
    .from(draft)
    .innerJoin(lead, eq(draft.leadId, lead.id))
    .innerJoin(company, eq(lead.companyId, company.id))
    .leftJoin(contact, eq(draft.contactId, contact.id))
    .where(
      and(
        eq(draft.status, 'sending'),
        ne(draft.id, draftId),
        notExists(
          db
            .select({ one: sql`1` })
            .from(message)
            .where(eq(message.draftId, draft.id)),
        ),
      ),
    );
  return {
    mailboxNewContacts: row?.mailboxNewContacts ?? 0,
    country: row?.country ?? 0,
    campaign: row?.campaign ?? 0,
    domain: row?.domain ?? 0,
  };
}

/** One `message` row (direction 'out') for a sent draft; returns its id. */
export async function insertOutboundMessage(
  db: DbOrTx,
  m: {
    leadId: string;
    contactId: string;
    draftId: string;
    mailboxId: string;
    result: SendResult;
    email: OutboundEmail;
    toEmail: string;
    model: string | null;
    provider: string | null;
    promptVersion: string | null;
    sentAt: Date;
  },
): Promise<string> {
  const to = m.toEmail.trim().toLowerCase();
  const toDomain = to.includes('@') ? to.slice(to.lastIndexOf('@') + 1) : null;
  const [row] = await db
    .insert(message)
    .values({
      leadId: m.leadId,
      contactId: m.contactId,
      direction: 'out',
      draftId: m.draftId,
      mailboxId: m.mailboxId,
      providerMsgId: m.result.providerMsgId,
      rfcMessageId: m.result.rfcMessageId,
      threadId: m.result.threadId ?? m.email.threadId ?? null,
      subject: m.email.subject,
      bodyText: m.email.text,
      inReplyTo: m.email.inReplyTo ?? null,
      references: m.email.references ?? [],
      fromEmail: m.email.from,
      toEmail: m.toEmail,
      toDomain,
      model: m.model,
      provider: m.provider,
      promptVersion: m.promptVersion,
      sentAt: m.sentAt,
    })
    .onConflictDoNothing({ target: [message.mailboxId, message.providerMsgId] })
    .returning({ id: message.id });
  if (row) return row.id;
  const [existing] = await db
    .select({ id: message.id })
    .from(message)
    .where(
      and(eq(message.mailboxId, m.mailboxId), eq(message.providerMsgId, m.result.providerMsgId)),
    )
    .limit(1);
  return existing!.id;
}

/** The outbound message recorded for a draft, if any. */
export async function outboundMessageForDraft(db: DbOrTx, draftId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: message.id })
    .from(message)
    .where(and(eq(message.draftId, draftId), eq(message.direction, 'out')))
    .limit(1);
  return row?.id ?? null;
}

/** The mailbox a message was sent or received on. */
export async function mailboxOfMessage(db: DbOrTx, messageId: string): Promise<string | null> {
  const [row] = await db
    .select({ mailboxId: message.mailboxId })
    .from(message)
    .where(eq(message.id, messageId))
    .limit(1);
  return row?.mailboxId ?? null;
}

/**
 * Block reasons the send sweep does not retry: only a new approval (or nothing) can clear
 * them, so re-running the gate each hour would only add `send.blocked` rows.
 */
export const SWEEP_SKIP_REASONS = [
  'email_suppressed',
  'domain_suppressed',
  'approval_stale',
  'not_approved',
  'reviewer_missing',
  'reviewer_role',
  'other_lead_contacted',
] as const;

/**
 * Drafts the send sweep may re-enqueue: `approved` (never `sending`), with a contact, and not
 * last blocked for a SWEEP_SKIP_REASONS reason (the latest `send.blocked` or `send.deferred`
 * row for the draft decides). Oldest approval first. The worker still runs the full gate.
 */
export async function sweepableApprovedDrafts(db: DbOrTx): Promise<string[]> {
  const skip = sql.join(
    SWEEP_SKIP_REASONS.map((r) => sql`${r}`),
    sql`, `,
  );
  const rows = await db
    .select({ id: draft.id })
    .from(draft)
    .where(
      and(
        eq(draft.status, 'approved'),
        sql`${draft.contactId} IS NOT NULL`,
        sql`NOT EXISTS (
          SELECT 1 FROM (
            SELECT ${activity.type} AS type, ${activity.payload} AS payload
            FROM ${activity}
            WHERE ${activity.leadId} = ${draft.leadId}
              AND ${activity.type} IN ('send.blocked', 'send.deferred')
              AND ${activity.payload}->>'draftId' = ${draft.id}::text
            ORDER BY ${activity.at} DESC
            LIMIT 1
          ) last
          WHERE last.type = 'send.blocked'
            AND jsonb_exists_any(last.payload->'reasons', ARRAY[${skip}]::text[])
        )`,
      ),
    )
    .orderBy(asc(draft.approvedAt), asc(draft.id));
  return rows.map((r) => r.id);
}
