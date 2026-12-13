// Inbox read model and consent recording (Task 30). Inbound mail is untrusted: bodies are
// returned as plain text and never interpreted as HTML.
import { and, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { ACTIVITY_TYPES, type DraftStatus, type Grade, type LeadStage } from '@leadgen/core/domain';
import type { ClassifyReplyOutput } from '@leadgen/core/llm-contracts';
import { company, consent, draft, lead, message } from '../schema';
import { recordActivity, type DbOrTx } from './activity';

export type InboxFilter = 'needs_action' | 'positive' | 'non_english' | 'all';

export interface InboxItem {
  messageId: string;
  leadId: string;
  companyLabel: string;
  country: string;
  receivedAt: Date;
  subject: string | null;
  snippet: string;
  intent: string | null;
  sentiment: string | null;
  asks: { price: boolean; timeline: boolean; scope: boolean } | null;
  nonEnglish: boolean;
  detectedLanguage: string | null;
  grade: Grade | null;
  stage: LeadStage;
  suggestedDraft: { id: string; status: DraftStatus } | null;
  whatsappRequested: boolean;
  consentRecorded: boolean;
  isBounce: boolean;
  isAutoReply: boolean;
}

const SNIPPET_LENGTH = 160;

export function snippetOf(text: string | null): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > SNIPPET_LENGTH ? `${flat.slice(0, SNIPPET_LENGTH - 1)}…` : flat;
}

/** Places names are never shown outside the Places UI: use the city instead (as notifications do). */
export function companyLabelOf(c: {
  name: string;
  nameSource: string;
  city: string | null;
  country: string;
}): string {
  return c.nameSource === 'places' ? `Lead in ${c.city ?? c.country}` : c.name;
}

function encodeCursor(at: Date, id: string): string {
  return `${at.toISOString()}|${id}`;
}

function decodeCursor(cursor: string): { at: Date; id: string } {
  const [iso, id] = cursor.split('|');
  const at = new Date(iso ?? '');
  if (!id || Number.isNaN(at.getTime())) throw new Error('invalid inbox cursor');
  return { at, id };
}

export async function listInbox(
  db: DbOrTx,
  a: { filter: InboxFilter; country?: string; limit: number; cursor?: string },
): Promise<{ items: InboxItem[]; nextCursor: string | null }> {
  const conds: SQL[] = [eq(message.direction, 'in')];
  if (a.filter !== 'all') {
    conds.push(
      sql`${message.classification} is not null`,
      eq(message.isBounce, false),
      eq(message.isAutoReply, false),
    );
  }
  if (a.filter === 'needs_action') {
    conds.push(
      eq(lead.stage, 'replied'),
      sql`not exists (select 1 from ${message} o where o.lead_id = ${message.leadId} and o.direction = 'out' and coalesce(o.sent_at, o.received_at) > ${message.receivedAt})`,
    );
  } else if (a.filter === 'positive') {
    conds.push(
      sql`(${message.classification}->>'sentiment' = 'positive' or ${message.classification}->>'intent' in ('interested', 'meeting_request'))`,
    );
  } else if (a.filter === 'non_english') {
    conds.push(eq(message.nonEnglish, true));
  }
  if (a.country) conds.push(eq(company.country, a.country));
  if (a.cursor) {
    const c = decodeCursor(a.cursor);
    conds.push(
      or(
        lt(message.receivedAt, c.at),
        and(eq(message.receivedAt, c.at), lt(message.id, c.id)),
      ) as SQL,
    );
  }

  const rows = await db
    .select({
      messageId: message.id,
      leadId: message.leadId,
      name: company.name,
      nameSource: company.nameSource,
      city: company.city,
      country: company.country,
      receivedAt: message.receivedAt,
      subject: message.subject,
      bodyText: message.bodyText,
      classification: message.classification,
      nonEnglish: message.nonEnglish,
      detectedLanguage: message.detectedLanguage,
      grade: lead.grade,
      stage: lead.stage,
      isBounce: message.isBounce,
      isAutoReply: message.isAutoReply,
    })
    .from(message)
    .innerJoin(lead, eq(lead.id, message.leadId))
    .innerJoin(company, eq(company.id, lead.companyId))
    .where(and(...conds))
    .orderBy(desc(message.receivedAt), desc(message.id))
    .limit(a.limit + 1);

  const page = rows.slice(0, a.limit);
  const ids = page.map((r) => r.messageId);
  const leadIds = [...new Set(page.map((r) => r.leadId))];

  const drafts = ids.length
    ? await db
        .select({ id: draft.id, status: draft.status, replyTo: draft.inReplyToMessageId })
        .from(draft)
        .where(inArray(draft.inReplyToMessageId, ids))
        .orderBy(desc(draft.createdAt))
    : [];
  const draftByMessage = new Map<string, { id: string; status: DraftStatus }>();
  for (const d of drafts) {
    if (d.replyTo && !draftByMessage.has(d.replyTo)) {
      draftByMessage.set(d.replyTo, { id: d.id, status: d.status });
    }
  }
  const consents = leadIds.length
    ? await db
        .select({ leadId: consent.leadId })
        .from(consent)
        .where(
          and(
            inArray(consent.leadId, leadIds),
            eq(consent.channel, 'whatsapp'),
            sql`${consent.revokedAt} is null`,
          ),
        )
    : [];
  const consented = new Set(consents.map((c) => c.leadId));

  const items: InboxItem[] = page.map((r) => {
    const c = r.classification as ClassifyReplyOutput | null;
    return {
      messageId: r.messageId,
      leadId: r.leadId,
      companyLabel: companyLabelOf(r),
      country: r.country,
      receivedAt: r.receivedAt ?? new Date(0),
      subject: r.subject,
      snippet: snippetOf(r.bodyText),
      intent: c?.intent ?? null,
      sentiment: c?.sentiment ?? null,
      asks: c?.asks ?? null,
      nonEnglish: r.nonEnglish,
      detectedLanguage: r.detectedLanguage,
      grade: (r.grade as Grade | null) ?? null,
      stage: r.stage,
      suggestedDraft: draftByMessage.get(r.messageId) ?? null,
      whatsappRequested: c?.wants_whatsapp === true,
      consentRecorded: consented.has(r.leadId),
      isBounce: r.isBounce,
      isAutoReply: r.isAutoReply,
    };
  });
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > a.limit && last?.receivedAt
      ? encodeCursor(last.receivedAt, last.messageId)
      : null;
  return { items, nextCursor };
}

export interface ThreadMessage {
  id: string;
  direction: 'in' | 'out';
  at: Date | null;
  subject: string | null;
  /** Plain text only; render as text, never as HTML. */
  bodyText: string;
  classification: ClassifyReplyOutput | null;
  nonEnglish: boolean;
  detectedLanguage: string | null;
  isBounce: boolean;
  isAutoReply: boolean;
  suggestedDraft: { id: string; status: DraftStatus } | null;
}

export interface Thread {
  leadId: string;
  companyLabel: string;
  country: string;
  stage: LeadStage;
  grade: Grade | null;
  messages: ThreadMessage[];
  consentRecorded: boolean;
}

/** Every message on the lead, oldest first; null when the lead does not exist. */
export async function loadThread(db: DbOrTx, leadId: string): Promise<Thread | null> {
  const [head] = await db
    .select({
      name: company.name,
      nameSource: company.nameSource,
      city: company.city,
      country: company.country,
      stage: lead.stage,
      grade: lead.grade,
    })
    .from(lead)
    .innerJoin(company, eq(company.id, lead.companyId))
    .where(eq(lead.id, leadId));
  if (!head) return null;
  const rows = await db
    .select()
    .from(message)
    .where(eq(message.leadId, leadId))
    .orderBy(sql`coalesce(${message.receivedAt}, ${message.sentAt})`, message.id);
  const drafts = await db
    .select({ id: draft.id, status: draft.status, replyTo: draft.inReplyToMessageId })
    .from(draft)
    .where(eq(draft.leadId, leadId))
    .orderBy(desc(draft.createdAt));
  const draftByMessage = new Map<string, { id: string; status: DraftStatus }>();
  for (const d of drafts) {
    if (d.replyTo && !draftByMessage.has(d.replyTo)) {
      draftByMessage.set(d.replyTo, { id: d.id, status: d.status });
    }
  }
  const [c] = await db
    .select({ id: consent.id })
    .from(consent)
    .where(
      and(
        eq(consent.leadId, leadId),
        eq(consent.channel, 'whatsapp'),
        sql`${consent.revokedAt} is null`,
      ),
    )
    .limit(1);
  return {
    leadId,
    companyLabel: companyLabelOf(head),
    country: head.country,
    stage: head.stage,
    grade: (head.grade as Grade | null) ?? null,
    consentRecorded: Boolean(c),
    messages: rows.map((m) => ({
      id: m.id,
      direction: m.direction,
      at: m.direction === 'in' ? m.receivedAt : m.sentAt,
      subject: m.subject,
      bodyText: m.bodyText ?? '',
      classification: (m.classification as ClassifyReplyOutput | null) ?? null,
      nonEnglish: m.nonEnglish,
      detectedLanguage: m.detectedLanguage,
      isBounce: m.isBounce,
      isAutoReply: m.isAutoReply,
      suggestedDraft: draftByMessage.get(m.id) ?? null,
    })),
  };
}

/** The inbound message's lead and market, or null (reclassify, consent evidence checks). */
export async function inboundMessageInfo(
  db: DbOrTx,
  messageId: string,
): Promise<{ leadId: string; country: string } | null> {
  const [row] = await db
    .select({ leadId: message.leadId, country: company.country })
    .from(message)
    .innerJoin(lead, eq(lead.id, message.leadId))
    .innerJoin(company, eq(company.id, lead.companyId))
    .where(and(eq(message.id, messageId), eq(message.direction, 'in')));
  return row ?? null;
}

/** Clears the saved classification so classify-reply runs again. */
export async function clearClassification(db: DbOrTx, messageId: string): Promise<void> {
  await db.update(message).set({ classification: null }).where(eq(message.id, messageId));
}

/**
 * Stores WhatsApp consent a person recorded after reading the reply (never inferred by the
 * LLM). `phoneE164` must already be normalised. Returns the consent id.
 */
export async function recordConsent(
  db: DbOrTx,
  a: {
    leadId: string;
    contactId: string | null;
    phoneE164: string;
    evidenceMessageId: string;
    userId: string;
  },
): Promise<string> {
  const run = async (tx: DbOrTx): Promise<string> => {
    const [row] = await tx
      .insert(consent)
      .values({
        leadId: a.leadId,
        contactId: a.contactId,
        channel: 'whatsapp',
        phoneE164: a.phoneE164,
        evidenceMessageId: a.evidenceMessageId,
        recordedBy: a.userId,
      })
      .returning({ id: consent.id });
    await recordActivity(tx, {
      leadId: a.leadId,
      actor: 'user',
      type: ACTIVITY_TYPES.consentRecorded,
      payload: { consentId: row!.id, channel: 'whatsapp', messageId: a.evidenceMessageId },
    });
    return row!.id;
  };
  if ('rollback' in db) return run(db);
  return (db as Exclude<DbOrTx, { rollback: unknown }>).transaction((tx) => run(tx));
}
