// The Approvals queue (ARCHITECTURE §5 step 8, PLAN Phase 4). A human approves, edits or
// rejects each draft here; approval records who approved it and the hash of the exact subject
// and body, which the send gate compares again at send time. Nothing here sends mail: the
// router enqueues a `send` job after the approval commits, and the send worker calls
// assertSendable() before Mailer.send().
//
// Decision: approval runs validateDraft's text checks and the compliance gate at the draft
// stage inside the approval transaction (the draft row locked FOR UPDATE). Any gate reason
// refuses the approval, except the operational switches (kill switch, paused mailbox, paused
// campaign): those can change before the send and the send gate checks them again.
import { and, asc, desc, eq, inArray, lt, notExists, sql } from 'drizzle-orm';
import {
  checkSendable,
  composeOutbound,
  approvalHash,
  type BlockReason,
  type CompanyDetails,
  type ComposedEmail,
  type SendContext,
} from '@leadgen/core/compliance';
import {
  ACTIVITY_TYPES,
  type DraftKind,
  type DraftStatus,
  type Grade,
  type RejectionReason,
} from '@leadgen/core/domain';
import { validateDraft, type DraftProblem } from '@leadgen/core/drafting';
import type { Fact } from '@leadgen/core/llm-contracts';
import type { NeedSignal } from '@leadgen/core/needs';
import { audit, company, contact, draft, lead, mailbox, message, needSignal } from '../schema';
import { recordActivity, type DbOrTx } from './activity';
import { loadPolicy, loadSendContext } from './compliance';
import { lockDraftForSend } from './send';
import { applyStageEvent } from './stages';

export interface ApprovalItem {
  draftId: string;
  leadId: string;
  kind: DraftKind;
  followUpNumber: number | null;
  status: DraftStatus;
  subject: string;
  body: string;
  originalSubject: string | null;
  originalBody: string | null;
  contactEmail: string;
  country: string;
  companyLabel: string;
  grade: Grade | null;
  evidence: { facts: Fact[]; needs: NeedSignal[] } | null;
  replyingTo: { text: string; at: Date } | null;
  promptVersion: string | null;
  model: string | null;
  updatedAt: Date;
  // Beyond the brief's interface, for the page:
  createdAt: Date;
  companyId: string;
  /** company.name_source: 'places' means the label is Places content (show attribution). */
  companyLabelSource: string;
  /** The latest audit screenshot, `screenshots/<companyId>/<YYYYMMDD>.png`. */
  screenshotKey: string | null;
}

export interface StuckSend {
  draftId: string;
  leadId: string;
  /** When the draft was claimed as `sending`. */
  since: Date;
  kind: DraftKind;
  country: string;
  companyLabel: string;
  /** Where the company name came from; `places` names need `<GoogleAttribution />`. */
  nameSource: string;
  contactEmail: string | null;
}

export type ApprovalErrorCode = 'not_found' | 'conflict' | 'invalid';

/** Thrown by the approval functions; the router maps it to a tRPC error code. */
export class ApprovalError extends Error {
  constructor(
    readonly code: ApprovalErrorCode,
    readonly problems: string[] = [],
  ) {
    super(problems.length ? `${code}: ${problems.join(', ')}` : code);
    this.name = 'ApprovalError';
  }
}

/** A draft that has sat in `sending` this long without a message row needs a person. */
export const STUCK_SEND_AFTER_MS = 15 * 60_000;

/** Gate reasons that do not refuse an approval: switches the send gate checks again. */
const OPERATIONAL: ReadonlySet<BlockReason> = new Set([
  'kill_switch',
  'mailbox_paused',
  'campaign_paused',
]);

/** validateDraft problems a reviewer's text can cause (evidence and offer are the model's). */
const TEXT_PROBLEMS: ReadonlySet<DraftProblem> = new Set([
  'empty',
  'too_long',
  'contains_footer',
  'contains_link',
  'placeholder_left',
  'deceptive_subject',
]);

/** The text checks of validateDraft for a human-edited subject and body. */
export function textProblems(
  kind: DraftKind,
  subject: string,
  body: string,
  meetingLinkUrl: string | null,
): DraftProblem[] {
  const v = validateDraft(
    { subject, body, evidence_refs: ['F1'], offer: 'website' },
    { kind, facts: [{ id: 'F1', text: '' }], allowedOffers: ['website'], meetingLinkUrl },
  );
  return v.ok ? [] : v.problems.filter((p) => TEXT_PROBLEMS.has(p));
}

type DraftRow = typeof draft.$inferSelect;

async function lockDraft(tx: DbOrTx, draftId: string): Promise<DraftRow> {
  const [d] = await tx.select().from(draft).where(eq(draft.id, draftId)).for('update');
  if (!d) throw new ApprovalError('not_found');
  return d;
}

function inTx<T>(db: DbOrTx, fn: (tx: DbOrTx) => Promise<T>): Promise<T> {
  if ('rollback' in db) return fn(db);
  return (db as Exclude<DbOrTx, { rollback: unknown }>).transaction((tx) => fn(tx));
}

const itemColumns = {
  draft,
  contactEmail: contact.email,
  country: company.country,
  companyLabel: company.name,
  companyLabelSource: company.nameSource,
  companyId: company.id,
  grade: lead.grade,
};

type ItemRow = {
  draft: DraftRow;
  contactEmail: string | null;
  country: string;
  companyLabel: string;
  companyLabelSource: string;
  companyId: string;
  grade: string | null;
};

function evidenceFacts(evidence: unknown): Fact[] {
  const facts = (evidence as { facts?: unknown } | null)?.facts;
  if (!Array.isArray(facts)) return [];
  return facts.filter(
    (f): f is Fact =>
      !!f && typeof (f as Fact).id === 'string' && typeof (f as Fact).text === 'string',
  );
}

async function toItems(db: DbOrTx, rows: ItemRow[]): Promise<ApprovalItem[]> {
  if (!rows.length) return [];
  const leadIds = [...new Set(rows.map((r) => r.draft.leadId))];
  const companyIds = [...new Set(rows.map((r) => r.companyId))];
  const replyIds = rows.map((r) => r.draft.inReplyToMessageId).filter((x): x is string => !!x);

  const needRows = await db
    .select()
    .from(needSignal)
    .where(inArray(needSignal.leadId, leadIds))
    .orderBy(desc(needSignal.confidence), asc(needSignal.createdAt), asc(needSignal.id));
  const needsByLead = new Map<string, NeedSignal[]>();
  for (const n of needRows) {
    const list = needsByLead.get(n.leadId) ?? [];
    list.push({
      service: n.service,
      evidence: n.evidence,
      confidence: n.confidence,
      source: n.source === 'rule' ? 'rule' : 'llm',
      ...(n.ruleKey ? { ruleKey: n.ruleKey } : {}),
      evidenceRefs: n.evidenceRefs,
    });
    needsByLead.set(n.leadId, list);
  }

  const replies = replyIds.length
    ? await db
        .select({
          id: message.id,
          text: message.bodyText,
          at: sql<Date>`coalesce(${message.receivedAt}, ${message.sentAt})`.mapWith(
            message.receivedAt,
          ),
        })
        .from(message)
        .where(inArray(message.id, replyIds))
    : [];
  const replyById = new Map(replies.map((m) => [m.id, m]));

  const shots = await db
    .selectDistinctOn([audit.companyId], {
      companyId: audit.companyId,
      key: audit.screenshotKey,
    })
    .from(audit)
    .where(and(inArray(audit.companyId, companyIds), sql`${audit.screenshotKey} IS NOT NULL`))
    .orderBy(audit.companyId, desc(audit.runAt));
  const shotByCompany = new Map(shots.map((s) => [s.companyId, s.key]));

  return rows.map((r) => {
    const d = r.draft;
    const facts = evidenceFacts(d.evidence);
    const needs = needsByLead.get(d.leadId) ?? [];
    const reply = d.inReplyToMessageId ? replyById.get(d.inReplyToMessageId) : undefined;
    return {
      draftId: d.id,
      leadId: d.leadId,
      kind: d.kind,
      followUpNumber: d.followUpNumber,
      status: d.status,
      subject: d.subject,
      body: d.body,
      originalSubject: d.originalSubject,
      originalBody: d.originalBody,
      contactEmail: r.contactEmail ?? '',
      country: r.country.trim(),
      companyLabel: r.companyLabel,
      grade: (r.grade?.trim() as Grade | undefined) ?? null,
      evidence: facts.length || needs.length ? { facts, needs } : null,
      replyingTo: reply ? { text: reply.text ?? '', at: reply.at } : null,
      promptVersion: d.promptVersion,
      model: d.model,
      updatedAt: d.updatedAt,
      createdAt: d.createdAt,
      companyId: r.companyId,
      companyLabelSource: r.companyLabelSource,
      screenshotKey: shotByCompany.get(r.companyId) ?? null,
    };
  });
}

function itemQuery(db: DbOrTx) {
  return db
    .select(itemColumns)
    .from(draft)
    .innerJoin(lead, eq(draft.leadId, lead.id))
    .innerJoin(company, eq(lead.companyId, company.id))
    .leftJoin(contact, eq(draft.contactId, contact.id));
}

/** Drafts waiting for a human, oldest first. */
export async function listApprovals(
  db: DbOrTx,
  f: { kind?: DraftKind; country?: string },
): Promise<ApprovalItem[]> {
  const rows = await itemQuery(db)
    .where(
      and(
        eq(draft.status, 'pending_approval'),
        f.kind ? eq(draft.kind, f.kind) : undefined,
        f.country ? eq(company.country, f.country.trim().toUpperCase()) : undefined,
      ),
    )
    .orderBy(asc(draft.createdAt), asc(draft.id));
  return toItems(db, rows);
}

/** One draft as the queue shows it, whatever its status. */
export async function getApprovalItem(db: DbOrTx, draftId: string): Promise<ApprovalItem | null> {
  const rows = await itemQuery(db).where(eq(draft.id, draftId)).limit(1);
  const [item] = await toItems(db, rows);
  return item ?? null;
}

export interface DraftStageReview {
  /** The email exactly as it will be sent (body, footer, List-Unsubscribe); null when it cannot be composed. */
  composed: ComposedEmail | null;
  from: string | null;
  to: string | null;
  /** checkSendable reasons at the draft stage (a `new` first-touch lead counts as qualified). */
  warnings: BlockReason[];
  /** No contact on the draft: it can never be sent. */
  noContact: boolean;
}

/** The gate context at the draft stage for this draft (optionally with unsaved text). */
async function reviewDraft(
  db: DbOrTx,
  d: DraftRow,
  a: { now: Date; companyDetails: CompanyDetails; subject?: string; body?: string },
): Promise<DraftStageReview> {
  if (!d.contactId) {
    return { composed: null, from: null, to: null, warnings: [], noContact: true };
  }
  const subject = a.subject ?? d.subject;
  const body = a.body ?? d.body;
  const ctx: SendContext = await loadSendContext(db, {
    stage: 'draft',
    leadId: d.leadId,
    contactId: d.contactId,
    draftId: d.id,
    now: a.now,
    companyDetails: a.companyDetails,
    composed: null,
  });
  if (ctx.draft) ctx.draft = { ...ctx.draft, subject, body };
  // Approving a first touch qualifies a `new` lead first, so judge it as qualified.
  if (d.kind === 'first_touch' && ctx.lead.stage === 'new') {
    ctx.lead = { ...ctx.lead, stage: 'qualified' };
  }
  const policy = await loadPolicy(db, ctx.company.country);
  const composed =
    policy && ctx.mailbox
      ? composeOutbound({
          subject,
          body,
          policy,
          companyDetails: a.companyDetails,
          mailbox: ctx.mailbox,
          contactEmail: ctx.contact.email,
          sourceUrl: ctx.contact.emailSourceUrl,
        })
      : null;
  const r = checkSendable(ctx);
  return {
    composed,
    from: ctx.mailbox?.fromAddress ?? null,
    to: ctx.contact.email,
    warnings: r.ok ? [] : r.reasons,
    noContact: false,
  };
}

/** The final email and the draft-stage gate verdict, for the preview pane. */
export async function draftStageReview(
  db: DbOrTx,
  a: {
    draftId: string;
    now: Date;
    companyDetails: CompanyDetails;
    subject?: string;
    body?: string;
  },
): Promise<DraftStageReview> {
  const [d] = await db.select().from(draft).where(eq(draft.id, a.draftId)).limit(1);
  if (!d) throw new ApprovalError('not_found');
  return reviewDraft(db, d, a);
}

/**
 * Saves a reviewer's edit of a pending draft. original_subject and original_body keep the
 * model's text. Throws `invalid` with the text problems, `conflict` when not pending.
 */
export async function editDraft(
  db: DbOrTx,
  a: { draftId: string; subject: string; body: string; meetingLinkUrl?: string | null },
): Promise<void> {
  await inTx(db, async (tx) => {
    const d = await lockDraft(tx, a.draftId);
    if (d.status !== 'pending_approval') throw new ApprovalError('conflict', [d.status]);
    const problems = textProblems(d.kind, a.subject, a.body, a.meetingLinkUrl ?? null);
    if (problems.length) throw new ApprovalError('invalid', problems);
    await tx
      .update(draft)
      .set({ subject: a.subject, body: a.body, updatedAt: sql`now()` })
      .where(eq(draft.id, a.draftId));
  });
}

/**
 * Approves a pending draft: locks it, checks the text and the draft-stage gate, qualifies a
 * `new` first-touch lead, records reviewer, time and approval hash, moves a first touch to
 * `approved_to_contact`, and writes `draft.approved`. The caller enqueues the send job after
 * the transaction commits.
 */
export async function approveDraft(
  db: DbOrTx,
  a: {
    draftId: string;
    userId: string;
    now: Date;
    companyDetails: CompanyDetails;
    meetingLinkUrl: string | null;
    /** The text the reviewer is looking at; saved first when it differs from the row. */
    subject?: string;
    body?: string;
    /** Batch approval of follow-ups: refuse (`not_<kind>`) any other kind. */
    requireKind?: DraftKind;
  },
): Promise<{ leadId: string; kind: DraftKind }> {
  return inTx(db, async (tx) => {
    const locked = await lockDraft(tx, a.draftId);
    if (a.requireKind && locked.kind !== a.requireKind) {
      throw new ApprovalError('invalid', [`not_${a.requireKind}`]);
    }
    if (locked.status !== 'pending_approval') {
      throw new ApprovalError('conflict', [locked.status]);
    }
    if (!locked.contactId) throw new ApprovalError('invalid', ['no_contact']);
    const d = { ...locked, subject: a.subject ?? locked.subject, body: a.body ?? locked.body };
    const problems = textProblems(d.kind, d.subject, d.body, a.meetingLinkUrl);
    if (problems.length) throw new ApprovalError('invalid', problems);
    if (d.subject !== locked.subject || d.body !== locked.body) {
      await tx
        .update(draft)
        .set({ subject: d.subject, body: d.body, updatedAt: sql`now()` })
        .where(eq(draft.id, d.id));
    }

    if (d.kind === 'first_touch') {
      await applyStageEvent(tx, {
        leadId: d.leadId,
        event: 'qualify',
        actor: 'user',
        userId: a.userId,
      });
    }
    const review = await reviewDraft(tx, d, { now: a.now, companyDetails: a.companyDetails });
    const blocking = review.warnings.filter((r) => !OPERATIONAL.has(r));
    if (blocking.length) throw new ApprovalError('invalid', blocking);

    await tx
      .update(draft)
      .set({
        status: 'approved',
        reviewerUserId: a.userId,
        approvedAt: a.now,
        approvedHash: approvalHash(d.subject, d.body),
        updatedAt: sql`now()`,
      })
      .where(eq(draft.id, d.id));
    if (d.kind === 'first_touch') {
      await applyStageEvent(tx, {
        leadId: d.leadId,
        event: 'first_touch_approved',
        actor: 'user',
        userId: a.userId,
        strict: true,
      });
    }
    await recordActivity(tx, {
      leadId: d.leadId,
      actor: 'user',
      type: ACTIVITY_TYPES.draftApproved,
      payload: { draftId: d.id, kind: d.kind, followUpNumber: d.followUpNumber, userId: a.userId },
    });
    return { leadId: d.leadId, kind: d.kind };
  });
}

export async function rejectDraft(
  db: DbOrTx,
  a: { draftId: string; userId: string; reason: RejectionReason; note: string | null },
): Promise<void> {
  await inTx(db, async (tx) => {
    const d = await lockDraft(tx, a.draftId);
    if (d.status !== 'pending_approval') throw new ApprovalError('conflict', [d.status]);
    const note = a.note?.trim() ? a.note.trim() : null;
    await tx
      .update(draft)
      .set({
        status: 'rejected',
        rejectionReason: a.reason,
        reviewNote: note,
        reviewerUserId: a.userId,
        updatedAt: sql`now()`,
      })
      .where(eq(draft.id, d.id));
    // The note is free text: it stays on the draft row, not in the activity payload.
    await recordActivity(tx, {
      leadId: d.leadId,
      actor: 'user',
      type: ACTIVITY_TYPES.draftRejected,
      payload: { draftId: d.id, kind: d.kind, reason: a.reason, userId: a.userId },
    });
  });
}

const noMessageRow = (db: DbOrTx) =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(message)
      .where(eq(message.draftId, draft.id)),
  );

/**
 * Drafts claimed as `sending` more than 15 minutes ago with no message row: the send worker
 * could not tell whether the email went out (send.blocked ['send_state_unknown']) or crashed
 * between claim and record. Oldest first.
 */
export async function stuckSends(db: DbOrTx, now: Date): Promise<StuckSend[]> {
  const cutoff = new Date(now.getTime() - STUCK_SEND_AFTER_MS);
  const rows = await db
    .select({
      draftId: draft.id,
      leadId: draft.leadId,
      since: draft.updatedAt,
      kind: draft.kind,
      country: company.country,
      companyLabel: company.name,
      nameSource: company.nameSource,
      contactEmail: contact.email,
    })
    .from(draft)
    .innerJoin(lead, eq(draft.leadId, lead.id))
    .innerJoin(company, eq(lead.companyId, company.id))
    .leftJoin(contact, eq(draft.contactId, contact.id))
    .where(and(eq(draft.status, 'sending'), lt(draft.updatedAt, cutoff), noMessageRow(db)))
    .orderBy(asc(draft.updatedAt), asc(draft.id));
  return rows.map((r) => ({ ...r, country: r.country.trim() }));
}

export type StuckSendOutcome = 'mark_sent' | 'return_to_approved';

export const MARKED_SENT_NOTE = 'Marked sent after checking the mailbox';
export const RETURNED_NOTE =
  'Not sent after checking the mailbox; returned to approved for a retry';

/**
 * An admin's answer for a stuck send, after checking the mailbox's Sent folder.
 * - `mark_sent`: the email went out. Records the outbound message (Message-ID pinned per draft,
 *   so replies thread onto it; no provider id is known), marks the draft `sent`, moves a first
 *   touch to `contacted`, writes `email.sent` and a `note`. Nothing is sent.
 * - `return_to_approved`: it did not. The draft goes back to `approved` (hash unchanged); the
 *   caller enqueues a send job after commit, which passes the gate again and reuses the same
 *   Message-ID.
 * Throws `conflict` unless the draft is still stuck (status `sending`, no message row, claimed
 * over 15 minutes ago), so an in-flight send is never touched.
 */
export async function resolveStuckSend(
  db: DbOrTx,
  a: {
    draftId: string;
    userId: string;
    outcome: StuckSendOutcome;
    now: Date;
    companyDetails: CompanyDetails;
    /** pinnedMessageId from @leadgen/integrations/mail (the send worker's Message-ID). */
    messageIdFor: (key: string, fromAddress: string) => string | null;
  },
): Promise<{ leadId: string; kind: DraftKind }> {
  return inTx(db, async (tx) => {
    const row = await lockDraft(tx, a.draftId);
    if (row.status !== 'sending') throw new ApprovalError('conflict', [row.status]);
    if (row.updatedAt.getTime() > a.now.getTime() - STUCK_SEND_AFTER_MS) {
      throw new ApprovalError('conflict', ['in_flight']);
    }
    const [existing] = await tx
      .select({ id: message.id })
      .from(message)
      .where(eq(message.draftId, row.id))
      .limit(1);
    if (existing) throw new ApprovalError('conflict', ['message_recorded']);

    if (a.outcome === 'return_to_approved') {
      await tx
        .update(draft)
        .set({ status: 'approved', updatedAt: sql`now()` })
        .where(eq(draft.id, row.id));
      await recordActivity(tx, {
        leadId: row.leadId,
        actor: 'user',
        type: ACTIVITY_TYPES.note,
        payload: { text: RETURNED_NOTE, draftId: row.id, userId: a.userId },
      });
      return { leadId: row.leadId, kind: row.kind };
    }

    const d = await lockDraftForSend(tx, row.id);
    if (!d) throw new ApprovalError('invalid', ['no_contact']);
    // The send worker's mailbox rule: the first mailbox of the country by id.
    const [mb] = await tx
      .select()
      .from(mailbox)
      .where(eq(mailbox.country, d.country))
      .orderBy(mailbox.id)
      .limit(1);
    if (!mb) throw new ApprovalError('invalid', ['no_mailbox']);
    const policy = await loadPolicy(tx, d.country);
    const composed = policy
      ? composeOutbound({
          subject: d.subject,
          body: d.body,
          policy,
          companyDetails: a.companyDetails,
          mailbox: mb,
          contactEmail: d.contactEmail,
          sourceUrl: d.emailSourceUrl,
        })
      : null;
    const parent =
      d.kind === 'reply' && d.replyTo
        ? { rfc: d.replyTo.rfcMessageId, thread: d.replyTo.threadId, refs: d.replyTo.references }
        : d.kind === 'follow_up' && d.firstTouch
          ? { rfc: d.firstTouch.rfcMessageId, thread: d.firstTouch.threadId, refs: [] }
          : null;
    const references = parent
      ? [...new Set([...parent.refs, ...(parent.rfc ? [parent.rfc] : [])])]
      : [];
    const to = d.contactEmail.trim().toLowerCase();
    const [m] = await tx
      .insert(message)
      .values({
        leadId: d.leadId,
        contactId: d.contactId,
        direction: 'out',
        draftId: d.id,
        mailboxId: mb.id,
        providerMsgId: null,
        rfcMessageId: a.messageIdFor(d.id, mb.fromAddress),
        threadId: parent?.thread ?? null,
        subject: d.subject,
        bodyText: composed?.text ?? d.body,
        inReplyTo: parent?.rfc ?? null,
        references,
        fromEmail: mb.fromAddress,
        toEmail: d.contactEmail,
        toDomain: to.includes('@') ? to.slice(to.lastIndexOf('@') + 1) : null,
        model: d.model,
        provider: d.provider,
        promptVersion: d.promptVersion,
        // The claim time: the send happened right after it.
        sentAt: row.updatedAt,
      })
      .returning({ id: message.id });

    await tx
      .update(draft)
      .set({ status: 'sent', updatedAt: sql`now()` })
      .where(eq(draft.id, d.id));
    if (d.kind === 'first_touch') {
      await applyStageEvent(tx, {
        leadId: d.leadId,
        event: 'first_touch_sent',
        actor: 'user',
        userId: a.userId,
      });
    }
    await recordActivity(tx, {
      leadId: d.leadId,
      actor: 'user',
      type: ACTIVITY_TYPES.emailSent,
      payload: {
        draftId: d.id,
        messageId: m!.id,
        kind: d.kind,
        mailboxId: mb.id,
        markedBy: a.userId,
      },
    });
    await recordActivity(tx, {
      leadId: d.leadId,
      actor: 'user',
      type: ACTIVITY_TYPES.note,
      payload: { text: MARKED_SENT_NOTE, draftId: d.id, userId: a.userId },
    });
    return { leadId: d.leadId, kind: d.kind };
  });
}
