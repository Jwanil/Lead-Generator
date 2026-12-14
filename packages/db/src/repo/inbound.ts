// Inbound mail: mailbox cursors, matching a reply to the lead we wrote to, and the writes the
// ingest-reply worker makes. Inbound mail is untrusted data: nothing here trusts an address
// in it beyond matching it against mail we actually sent.
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { ContactStatus, RejectionReason } from '@leadgen/core/domain';
import type { InboundEmail } from '@leadgen/core/mail';
import { threadKeys } from '@leadgen/core/inbound';
import { activity, contact, draft, lead, mailbox, message } from '../schema';
import type { DbOrTx } from './activity';
import { suppressionStatus } from './suppression';

/** `Name <A@Shop.example>` -> `a@shop.example`; null when it is not an address. */
export function bareAddress(s: string | null | undefined): string | null {
  if (!s) return null;
  const m = /<([^<>]*)>/.exec(s);
  const a = (m ? m[1]! : s).trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a) ? a : null;
}

export async function loadMailbox(
  db: DbOrTx,
  id: string,
): Promise<{
  id: string;
  country: string;
  fromAddress: string;
  unsubscribeAddress: string;
  pollCursor: string | null;
} | null> {
  const [row] = await db
    .select({
      id: mailbox.id,
      country: mailbox.country,
      fromAddress: mailbox.fromAddress,
      unsubscribeAddress: mailbox.unsubscribeAddress,
      pollCursor: mailbox.pollCursor,
    })
    .from(mailbox)
    .where(eq(mailbox.id, id));
  return row ?? null;
}

/** Every address our mailboxes send from or receive unsubscribes at (lower-case). */
export async function ownAddresses(db: DbOrTx): Promise<Set<string>> {
  const rows = await db
    .select({ from: mailbox.fromAddress, unsub: mailbox.unsubscribeAddress })
    .from(mailbox);
  const out = new Set<string>();
  for (const r of rows) {
    for (const a of [r.from, r.unsub]) {
      const b = bareAddress(a);
      if (b) out.add(b);
    }
  }
  return out;
}

export async function saveMailboxCursor(
  db: DbOrTx,
  id: string,
  cursor: string,
  at: Date,
): Promise<void> {
  await db.update(mailbox).set({ pollCursor: cursor, lastPolledAt: at }).where(eq(mailbox.id, id));
}

export async function inboundExists(
  db: DbOrTx,
  mailboxId: string,
  providerMsgId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: message.id })
    .from(message)
    .where(and(eq(message.mailboxId, mailboxId), eq(message.providerMsgId, providerMsgId)))
    .limit(1);
  return row !== undefined;
}

/** A stored inbound message that was recorded as a hard bounce, else null. */
export async function storedHardBounce(
  db: DbOrTx,
  mailboxId: string,
  providerMsgId: string,
): Promise<{ messageId: string; leadId: string; contactId: string | null } | null> {
  const [row] = await db
    .select({ id: message.id, leadId: message.leadId, contactId: message.contactId })
    .from(message)
    .where(
      and(
        eq(message.mailboxId, mailboxId),
        eq(message.providerMsgId, providerMsgId),
        eq(message.direction, 'in'),
        eq(message.isBounce, true),
        eq(message.bounceType, 'hard'),
      ),
    )
    .limit(1);
  return row ? { messageId: row.id, leadId: row.leadId, contactId: row.contactId } : null;
}

/**
 * The id of an already stored inbound message that went down the normal reply path (it has an
 * `email.received` activity) but has no classification yet, else null. The worker re-enqueues
 * its classify-reply job (same job id) when the mailbox delivers it again, so a classify job
 * lost after the message row committed is recovered on the next poll.
 */
export async function pendingClassification(
  db: DbOrTx,
  mailboxId: string,
  providerMsgId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: message.id })
    .from(message)
    .where(
      and(
        eq(message.mailboxId, mailboxId),
        eq(message.providerMsgId, providerMsgId),
        eq(message.direction, 'in'),
        isNull(message.classification),
        sql`EXISTS (SELECT 1 FROM ${activity} WHERE ${activity.leadId} = ${message.leadId}
          AND ${activity.type} = 'email.received'
          AND ${activity.payload}->>'messageId' = ${message.id}::text)`,
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

export interface ThreadMatch {
  leadId: string;
  contactId: string | null;
  via: 'thread' | 'header' | 'from';
}

const outbound = (mailboxId: string) =>
  and(eq(message.mailboxId, mailboxId), eq(message.direction, 'out'));
const newestFirst = [sql`${message.sentAt} DESC NULLS LAST`, desc(message.id)];

/** The outbound row's contact, or the lead's company contact with the address it went to. */
async function contactFor(
  db: DbOrTx,
  row: { leadId: string; contactId: string | null; toEmail: string | null },
): Promise<string | null> {
  if (row.contactId) return row.contactId;
  const to = bareAddress(row.toEmail);
  if (!to) return null;
  const [c] = await db
    .select({ id: contact.id })
    .from(contact)
    .innerJoin(lead, eq(lead.companyId, contact.companyId))
    .where(and(eq(lead.id, row.leadId), sql`lower(${contact.email}) = ${to}`))
    .limit(1);
  return c?.id ?? null;
}

/**
 * The lead an inbound email belongs to, from mail we sent from this mailbox: the provider
 * thread id, then In-Reply-To/References against our `rfc_message_id`, then the sender's
 * address against contacts we sent mail to (most recent lead). null when nothing matches.
 */
export async function matchInbound(
  db: DbOrTx,
  mailboxId: string,
  e: InboundEmail,
): Promise<ThreadMatch | null> {
  const cols = { leadId: message.leadId, contactId: message.contactId, toEmail: message.toEmail };
  const { threadId, rfcIds } = threadKeys(e);
  if (threadId) {
    const [row] = await db
      .select(cols)
      .from(message)
      .where(and(outbound(mailboxId), eq(message.threadId, threadId)))
      .orderBy(...newestFirst)
      .limit(1);
    if (row) return { leadId: row.leadId, contactId: await contactFor(db, row), via: 'thread' };
  }
  if (rfcIds.length) {
    // rfc_message_id is stored as sent (normally with angle brackets); match both spellings.
    const spellings = rfcIds.flatMap((id) => [`<${id}>`, id]);
    const [row] = await db
      .select(cols)
      .from(message)
      .where(and(outbound(mailboxId), inArray(message.rfcMessageId, spellings)))
      .orderBy(...newestFirst)
      .limit(1);
    if (row) return { leadId: row.leadId, contactId: await contactFor(db, row), via: 'header' };
  }
  const sender = bareAddress(e.from);
  if (sender) {
    const [row] = await db
      .select({ leadId: message.leadId, contactId: contact.id })
      .from(message)
      .innerJoin(lead, eq(lead.id, message.leadId))
      .innerJoin(
        contact,
        or(
          eq(contact.id, message.contactId),
          and(
            isNull(message.contactId),
            eq(contact.companyId, lead.companyId),
            sql`lower(${contact.email}) = lower(${message.toEmail})`,
          ),
        ),
      )
      .where(and(outbound(mailboxId), sql`lower(${contact.email}) = ${sender}`))
      .orderBy(...newestFirst)
      .limit(1);
    if (row) return { leadId: row.leadId, contactId: row.contactId, via: 'from' };
  }
  return null;
}

/**
 * Contacts with this address (case-insensitive) that we sent mail to, each with the leads that
 * mail was for, most recently mailed first. Empty when we never wrote to the address.
 */
export async function contactsByEmail(
  db: DbOrTx,
  email: string,
): Promise<{ contactId: string; leadIds: string[] }[]> {
  const e = bareAddress(email);
  if (!e) return [];
  const rows = await db
    .select({
      contactId: contact.id,
      leadId: message.leadId,
      last: sql<string>`max(${message.sentAt})`,
    })
    .from(contact)
    .innerJoin(lead, eq(lead.companyId, contact.companyId))
    .innerJoin(
      message,
      and(
        eq(message.leadId, lead.id),
        eq(message.direction, 'out'),
        or(
          eq(message.contactId, contact.id),
          and(isNull(message.contactId), sql`lower(${message.toEmail}) = ${e}`),
        ),
      ),
    )
    .where(sql`lower(${contact.email}) = ${e}`)
    .groupBy(contact.id, message.leadId)
    .orderBy(sql`max(${message.sentAt}) DESC NULLS LAST`, asc(contact.id));
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.contactId, [...(out.get(r.contactId) ?? []), r.leadId]);
  return [...out].map(([contactId, leadIds]) => ({ contactId, leadIds }));
}

/** Every contact id with this address (case-insensitive), mailed or not. */
export async function contactIdsWithEmail(db: DbOrTx, email: string): Promise<string[]> {
  const e = bareAddress(email);
  if (!e) return [];
  const rows = await db
    .select({ id: contact.id })
    .from(contact)
    .where(sql`lower(${contact.email}) = ${e}`)
    .orderBy(asc(contact.id));
  return rows.map((r) => r.id);
}

export async function contactEmail(db: DbOrTx, contactId: string): Promise<string | null> {
  const [row] = await db
    .select({ email: contact.email })
    .from(contact)
    .where(eq(contact.id, contactId));
  return row?.email ?? null;
}

/**
 * The most recent outbound message of this lead to this contact, and whether it was the first
 * touch (its draft's kind, or, without a draft, the lead's earliest outbound message).
 */
export async function outboundToContact(
  db: DbOrTx,
  leadId: string,
  contactId: string,
): Promise<{ messageId: string; firstTouch: boolean } | null> {
  const [row] = await db
    .select({ id: message.id, kind: draft.kind })
    .from(message)
    .leftJoin(draft, eq(draft.id, message.draftId))
    .where(
      and(
        eq(message.leadId, leadId),
        eq(message.direction, 'out'),
        eq(message.contactId, contactId),
      ),
    )
    .orderBy(...newestFirst)
    .limit(1);
  if (!row) return null;
  if (row.kind) return { messageId: row.id, firstTouch: row.kind === 'first_touch' };
  const [first] = await db
    .select({ id: message.id })
    .from(message)
    .where(and(eq(message.leadId, leadId), eq(message.direction, 'out')))
    .orderBy(sql`${message.sentAt} ASC NULLS LAST`, asc(message.id))
    .limit(1);
  return { messageId: row.id, firstTouch: first?.id === row.id };
}

/**
 * Another contact of the lead's company that can still be mailed: `active`, MX not known to
 * fail, and neither the address nor its domain suppressed. null when there is none.
 */
export async function otherEligibleContact(
  db: DbOrTx,
  leadId: string,
  excludeContactId: string,
): Promise<string | null> {
  const rows = await db
    .select({ id: contact.id, email: contact.email, mxOk: contact.mxOk })
    .from(contact)
    .innerJoin(lead, eq(lead.companyId, contact.companyId))
    .where(
      and(
        eq(lead.id, leadId),
        eq(contact.status, 'active'),
        sql`${contact.id} <> ${excludeContactId}`,
      ),
    )
    .orderBy(asc(contact.roleAddress), asc(contact.email));
  for (const c of rows) {
    if (c.mxOk === false) continue;
    const s = await suppressionStatus(db, c.email);
    if (!s.email && !s.domain) return c.id;
  }
  return null;
}

/** Stores one inbound message; null when (mailbox, provider id) is already stored. */
export async function insertInboundMessage(
  db: DbOrTx,
  m: {
    leadId: string;
    contactId: string | null;
    mailboxId: string;
    e: InboundEmail;
    flags: {
      isBounce: boolean;
      bounceType: 'hard' | 'soft' | null;
      isAutoReply: boolean;
      isComplaint: boolean;
      nonEnglish: boolean;
      detectedLanguage: string | null;
    };
  },
): Promise<string | null> {
  const { e, flags } = m;
  const rows = await db
    .insert(message)
    .values({
      leadId: m.leadId,
      contactId: m.contactId,
      direction: 'in',
      mailboxId: m.mailboxId,
      providerMsgId: e.providerMsgId,
      threadId: e.threadId,
      rfcMessageId: e.rfcMessageId,
      inReplyTo: e.inReplyTo,
      references: e.references,
      subject: e.subject,
      bodyText: e.text,
      receivedAt: e.receivedAt,
      fromEmail: bareAddress(e.from),
      toEmail: bareAddress(e.to[0]),
      isBounce: flags.isBounce,
      bounceType: flags.bounceType,
      isAutoReply: flags.isAutoReply,
      isComplaint: flags.isComplaint,
      nonEnglish: flags.nonEnglish,
      detectedLanguage: flags.detectedLanguage,
    })
    .onConflictDoNothing({ target: [message.mailboxId, message.providerMsgId] })
    .returning({ id: message.id });
  return rows[0]?.id ?? null;
}

export async function setContactStatus(
  db: DbOrTx,
  contactId: string,
  status: ContactStatus,
): Promise<void> {
  await db.update(contact).set({ status }).where(eq(contact.id, contactId));
}

const STATUS_RANK: Record<ContactStatus, number> = {
  active: 0,
  bounced: 1,
  unsubscribed: 2,
  do_not_contact: 3,
};

/**
 * Like setContactStatus, but never lowers a status: active < bounced < unsubscribed <
 * do_not_contact. A late bounce does not turn an unsubscribed contact into a bounced one.
 */
export async function escalateContactStatus(
  db: DbOrTx,
  contactId: string,
  status: ContactStatus,
): Promise<void> {
  const lower = (Object.keys(STATUS_RANK) as ContactStatus[]).filter(
    (s) => STATUS_RANK[s] < STATUS_RANK[status],
  );
  if (!lower.length) return;
  await db
    .update(contact)
    .set({ status })
    .where(and(eq(contact.id, contactId), inArray(contact.status, lower)));
}

/** pending_approval and approved drafts of the lead → rejected; returns how many. */
export async function rejectOpenDrafts(
  db: DbOrTx,
  leadId: string,
  reason: RejectionReason,
  note: `system: ${string}`,
): Promise<number> {
  const rows = await db
    .update(draft)
    .set({ status: 'rejected', rejectionReason: reason, reviewNote: note, updatedAt: sql`now()` })
    .where(and(eq(draft.leadId, leadId), inArray(draft.status, ['pending_approval', 'approved'])))
    .returning({ id: draft.id });
  return rows.length;
}
