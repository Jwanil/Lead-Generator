// Drafting data access: what the `draft` worker needs to read about a lead, the one insert
// that creates a draft, and the scans the `follow-up` worker runs. Drafts are created as
// pending_approval and are never sent from here (a human approves them in the UI).
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { ContactOption } from '@leadgen/core/drafting';
import {
  ACTIVITY_TYPES,
  CURRENCY_BY_COUNTRY,
  type DraftKind,
  type LeadStage,
} from '@leadgen/core/domain';
import type { Fact } from '@leadgen/core/llm-contracts';
import type { NeedSignal } from '@leadgen/core/needs';
import {
  activity,
  company,
  contact,
  draft,
  experiment,
  lead,
  message,
  needSignal,
} from '../schema';
import type { DbOrTx } from './activity';
import { suppressionStatus } from './suppression';

export interface DraftingContext {
  leadId: string;
  stage: LeadStage;
  country: string;
  timezone: string | null;
  companyLabel: string;
  currency: string;
  needs: NeedSignal[];
  /** One fact per need, same order as `needs` (F1 describes needs[0]). */
  facts: Fact[];
  bestAngle: string | null;
  contacts: ContactOption[];
  thread: {
    id: string;
    direction: 'in' | 'out';
    text: string;
    rfcMessageId: string | null;
    at: Date;
    contactId: string | null;
  }[];
  /** The contact the first touch went to, when one was sent. */
  firstTouchContactId: string | null;
}

export async function loadDraftingContext(
  db: DbOrTx,
  leadId: string,
): Promise<DraftingContext | null> {
  const [row] = await db
    .select({ lead, company })
    .from(lead)
    .innerJoin(company, eq(lead.companyId, company.id))
    .where(eq(lead.id, leadId))
    .limit(1);
  if (!row) return null;
  const co = row.company;

  const needRows = await db
    .select()
    .from(needSignal)
    .where(eq(needSignal.leadId, leadId))
    .orderBy(desc(needSignal.confidence), asc(needSignal.createdAt), asc(needSignal.id));
  const needs: NeedSignal[] = needRows.map((n) => ({
    service: n.service,
    evidence: n.evidence,
    confidence: n.confidence,
    source: n.source === 'rule' ? 'rule' : 'llm',
    ...(n.ruleKey ? { ruleKey: n.ruleKey } : {}),
    evidenceRefs: n.evidenceRefs,
  }));
  const facts: Fact[] = needs.map((n, i) => ({ id: `F${i + 1}`, text: n.evidence }));

  const contactRows = await db
    .select()
    .from(contact)
    .where(eq(contact.companyId, co.id))
    .orderBy(asc(contact.email));
  const contacts: ContactOption[] = [];
  for (const c of contactRows) {
    const s = await suppressionStatus(db, c.email);
    contacts.push({
      id: c.id,
      email: c.email,
      status: c.status,
      roleAddress: c.roleAddress,
      mxOk: c.mxOk,
      emailSourceUrl: c.emailSourceUrl,
      suppressed: s.email || s.domain,
    });
  }

  const msgs = await db
    .select()
    .from(message)
    .where(eq(message.leadId, leadId))
    .orderBy(asc(sql`coalesce(${message.sentAt}, ${message.receivedAt})`), asc(message.id));
  const thread = msgs.map((m) => ({
    id: m.id,
    direction: m.direction,
    text: m.bodyText ?? '',
    rfcMessageId: m.rfcMessageId,
    at: (m.sentAt ?? m.receivedAt ?? new Date(0)) as Date,
    contactId: m.contactId,
  }));

  const [first] = await db
    .select({ contactId: message.contactId })
    .from(message)
    .innerJoin(draft, eq(message.draftId, draft.id))
    .where(
      and(eq(message.leadId, leadId), eq(message.direction, 'out'), eq(draft.kind, 'first_touch')),
    )
    .orderBy(asc(message.sentAt))
    .limit(1);

  const analysis = row.lead.analysis as { bestAngle?: unknown } | null;
  const country = co.country.trim().toUpperCase();
  return {
    leadId,
    stage: row.lead.stage,
    country,
    timezone: co.timezone,
    companyLabel: co.name,
    currency: co.currency ?? (CURRENCY_BY_COUNTRY as Record<string, string>)[country] ?? 'USD',
    needs,
    facts,
    bestAngle: typeof analysis?.bestAngle === 'string' ? analysis.bestAngle : null,
    contacts,
    thread,
    firstTouchContactId: first?.contactId ?? null,
  };
}

/**
 * Whether a draft of this kind is already waiting or on its way. Numbered follow-ups also
 * count once rejected or sent, so the scan never drafts the same follow-up twice.
 */
export async function openDraftExists(
  db: DbOrTx,
  leadId: string,
  kind: DraftKind,
  followUpNumber: number | null,
): Promise<boolean> {
  const sameNumber =
    followUpNumber === null
      ? isNull(draft.followUpNumber)
      : eq(draft.followUpNumber, followUpNumber);
  const open = inArray(draft.status, ['pending_approval', 'approved', 'sending']);
  const [row] = await db
    .select({ id: draft.id })
    .from(draft)
    .where(
      and(
        eq(draft.leadId, leadId),
        eq(draft.kind, kind),
        sameNumber,
        followUpNumber === null ? open : undefined,
      ),
    )
    .limit(1);
  return !!row;
}

/** Decision: named createDraft so it never clashes with the `insertDraft` test factory. */
export async function createDraft(
  db: DbOrTx,
  d: {
    leadId: string;
    contactId: string;
    kind: DraftKind;
    followUpNumber: number | null;
    inReplyToMessageId: string | null;
    subject: string;
    body: string;
    evidence: unknown;
    model: string | null;
    provider: string | null;
    promptVersion: string | null;
    experimentKey: string | null;
  },
): Promise<string> {
  const [row] = await db
    .insert(draft)
    .values({
      leadId: d.leadId,
      contactId: d.contactId,
      kind: d.kind,
      followUpNumber: d.followUpNumber,
      inReplyToMessageId: d.inReplyToMessageId,
      subject: d.subject,
      body: d.body,
      originalSubject: d.subject,
      originalBody: d.body,
      evidence: d.evidence,
      model: d.model,
      provider: d.provider,
      promptVersion: d.promptVersion,
      experimentKey: d.experimentKey,
      language: 'en',
      status: 'pending_approval',
    })
    .returning({ id: draft.id });
  return row!.id;
}

export async function runningExperiment(
  db: DbOrTx,
  promptName: 'draft',
): Promise<{ key: string; arms: string[] } | null> {
  const [row] = await db
    .select({ key: experiment.key, arms: experiment.arms })
    .from(experiment)
    .where(and(eq(experiment.promptName, promptName), eq(experiment.status, 'running')))
    .orderBy(desc(experiment.startedAt))
    .limit(1);
  return row ?? null;
}

/** The inbound message a reply draft answers: who wrote and what the classifier used. */
export async function loadInboundForReply(
  db: DbOrTx,
  leadId: string,
  messageId: string,
): Promise<{
  contactId: string | null;
  model: string | null;
  provider: string | null;
  promptVersion: string | null;
  /** The classifier's intent, when the message was classified. */
  intent: string | null;
} | null> {
  const [row] = await db
    .select({
      intent: sql<string | null>`${message.classification}->>'intent'`,
      contactId: message.contactId,
      model: message.model,
      provider: message.provider,
      promptVersion: message.promptVersion,
    })
    .from(message)
    .where(and(eq(message.id, messageId), eq(message.leadId, leadId), eq(message.direction, 'in')))
    .limit(1);
  return row ?? null;
}

export async function followUpCandidates(
  db: DbOrTx,
  now: Date,
): Promise<
  {
    leadId: string;
    country: string;
    timezone: string | null;
    firstTouchSentAt: Date;
    followUpsSent: { n: 1 | 2; sentAt: Date }[];
    exhaustedRecorded: boolean;
  }[]
> {
  void now;
  const leads = await db
    .select({ id: lead.id, country: company.country, timezone: company.timezone })
    .from(lead)
    .innerJoin(company, eq(lead.companyId, company.id))
    .where(eq(lead.stage, 'contacted'))
    .orderBy(asc(lead.id));
  const out: Awaited<ReturnType<typeof followUpCandidates>> = [];
  for (const l of leads) {
    const sent = await db
      .select({ kind: draft.kind, n: draft.followUpNumber, sentAt: message.sentAt })
      .from(message)
      .innerJoin(draft, eq(message.draftId, draft.id))
      .where(and(eq(message.leadId, l.id), eq(message.direction, 'out'), isNotNull(message.sentAt)))
      .orderBy(asc(message.sentAt));
    const first = sent.find((s) => s.kind === 'first_touch')?.sentAt;
    if (!first) continue;
    const [reply] = await db
      .select({ id: message.id })
      .from(message)
      .where(
        and(
          eq(message.leadId, l.id),
          eq(message.direction, 'in'),
          eq(message.isAutoReply, false),
          sql`coalesce(${message.receivedAt}, ${message.sentAt}) >= ${first}`,
        ),
      )
      .limit(1);
    if (reply) continue;
    const followUpsSent = sent
      .filter((s) => s.kind === 'follow_up' && (s.n === 1 || s.n === 2) && s.sentAt)
      .map((s) => ({ n: s.n as 1 | 2, sentAt: s.sentAt! }));
    const [ex] = await db
      .select({ id: activity.id })
      .from(activity)
      .where(and(eq(activity.leadId, l.id), eq(activity.type, ACTIVITY_TYPES.sequenceExhausted)))
      .limit(1);
    out.push({
      leadId: l.id,
      country: l.country,
      timezone: l.timezone,
      firstTouchSentAt: first,
      followUpsSent,
      exhaustedRecorded: !!ex,
    });
  }
  return out;
}

/** Replied leads whose "not now" date has come: the latest not_now inbound message each. */
export async function notNowDue(
  db: DbOrTx,
  now: Date,
): Promise<{ leadId: string; inboundMessageId: string }[]> {
  const leads = await db
    .select({ id: lead.id })
    .from(lead)
    .where(
      and(eq(lead.stage, 'replied'), isNotNull(lead.nextActionAt), lte(lead.nextActionAt, now)),
    )
    .orderBy(asc(lead.id));
  const out: { leadId: string; inboundMessageId: string }[] = [];
  for (const l of leads) {
    const [m] = await db
      .select({ id: message.id })
      .from(message)
      .where(
        and(
          eq(message.leadId, l.id),
          eq(message.direction, 'in'),
          sql`${message.classification}->>'intent' = 'not_now'`,
        ),
      )
      .orderBy(desc(sql`coalesce(${message.receivedAt}, ${message.sentAt})`), desc(message.id))
      .limit(1);
    if (m) out.push({ leadId: l.id, inboundMessageId: m.id });
  }
  return out;
}

/** Clears the scheduled follow-up date once its job has been queued. */
export async function clearNextAction(db: DbOrTx, leadId: string): Promise<void> {
  await db.update(lead).set({ nextActionAt: null }).where(eq(lead.id, leadId));
}
