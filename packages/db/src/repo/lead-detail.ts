// Everything the lead detail page shows about one lead, in one read (Task 28).
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import {
  ACTIVITY_TYPES,
  type ContactStatus,
  type DraftKind,
  type DraftStatus,
  type FieldSource,
  type Grade,
  type LeadStage,
  type Reason,
} from '@leadgen/core/domain';
import type { ClassifyReplyOutput } from '@leadgen/core/llm-contracts';
import type { AuditSummary, NeedSignal } from '@leadgen/core/needs';
import {
  activity,
  audit,
  company,
  consent,
  contact,
  draft,
  lead,
  meeting,
  message,
  needSignal,
  scoreEvent,
} from '../schema';
import { inTx, summaryFromRaw, type LeadAnalysis } from './needs';
import { recordActivity, type DbOrTx } from './activity';
import { suppressionStatus } from './suppression';

export interface LeadDetail {
  lead: {
    id: string;
    stage: LeadStage;
    grade: Grade | null;
    fit: number | null;
    engagement: number | null;
    conversion: number | null;
    explanation: { reasons: Reason[]; dealBand: string | null } | null;
    nextActionAt: Date | null;
    needsStatus: string;
    analysis: LeadAnalysis | null;
  };
  company: {
    id: string;
    name: string;
    nameSource: FieldSource;
    phoneE164: string | null;
    phoneVisible: boolean;
    addressText: string | null;
    websiteUrl: string | null;
    country: string;
    city: string | null;
    timezone: string | null;
    placeId: string | null;
    confirmedAt: Date | null;
    socialLinks: string[];
  };
  audit: {
    summary: AuditSummary;
    screenshotKey: string | null;
    runAt: Date;
    status: string;
  } | null;
  needs: NeedSignal[];
  scoreHistory: {
    at: Date;
    fit: number | null;
    conversion: number | null;
    grade: Grade | null;
    trigger: string | null;
  }[];
  thread: {
    id: string;
    direction: 'in' | 'out';
    at: Date;
    subject: string | null;
    text: string;
    classification: ClassifyReplyOutput | null;
    nonEnglish: boolean;
  }[];
  timeline: { at: Date; actor: string; type: string; payload: Record<string, unknown> }[];
  contacts: {
    id: string;
    email: string;
    status: ContactStatus;
    roleAddress: boolean;
    suppressed: boolean;
    sourceUrl: string | null;
  }[];
  drafts: { id: string; kind: DraftKind; status: DraftStatus; subject: string; updatedAt: Date }[];
  consents: { channel: string; phoneE164: string | null; grantedAt: Date }[];
  meetings: { startsAt: Date; source: string }[];
}

function explanationOf(raw: unknown): LeadDetail['lead']['explanation'] {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { reasons?: unknown; dealBand?: unknown };
  if (!Array.isArray(r.reasons)) return null;
  return {
    reasons: r.reasons as Reason[],
    dealBand: typeof r.dealBand === 'string' ? r.dealBand : null,
  };
}

/** The lead with its company, audit, needs, scores, thread, timeline and so on; null if unknown. */
export async function getLeadDetail(db: DbOrTx, leadId: string): Promise<LeadDetail | null> {
  const [row] = await db
    .select({ lead, company })
    .from(lead)
    .innerJoin(company, eq(company.id, lead.companyId))
    .where(eq(lead.id, leadId))
    .limit(1);
  if (!row) return null;
  const { lead: l, company: co } = row;

  const [auditRow] = await db
    .select()
    .from(audit)
    .where(eq(audit.companyId, co.id))
    .orderBy(desc(audit.runAt), desc(audit.id))
    .limit(1);
  const [needs, scores, messages, activities, contacts, drafts, consents, meetings] =
    await Promise.all([
      db
        .select()
        .from(needSignal)
        .where(eq(needSignal.leadId, leadId))
        .orderBy(desc(needSignal.confidence), asc(needSignal.id)),
      db
        .select()
        .from(scoreEvent)
        .where(eq(scoreEvent.leadId, leadId))
        .orderBy(asc(scoreEvent.at), asc(scoreEvent.id)),
      db
        .select()
        .from(message)
        .where(eq(message.leadId, leadId))
        .orderBy(asc(sql`coalesce(${message.sentAt}, ${message.receivedAt})`), asc(message.id)),
      db
        .select()
        .from(activity)
        .where(eq(activity.leadId, leadId))
        .orderBy(desc(activity.at), desc(activity.id)),
      db.select().from(contact).where(eq(contact.companyId, co.id)).orderBy(asc(contact.email)),
      db.select().from(draft).where(eq(draft.leadId, leadId)).orderBy(desc(draft.updatedAt)),
      db
        .select()
        .from(consent)
        .where(and(eq(consent.leadId, leadId), isNull(consent.revokedAt)))
        .orderBy(asc(consent.grantedAt)),
      db.select().from(meeting).where(eq(meeting.leadId, leadId)).orderBy(asc(meeting.startsAt)),
    ]);

  const suppressed = await Promise.all(
    contacts.map(async (c) => {
      const s = await suppressionStatus(db, c.email);
      return s.email || s.domain;
    }),
  );
  const summary = summaryFromRaw(auditRow?.raw);
  // Phone outreach is manual_only and follows engagement: show the number only once the
  // business has replied or a person recorded consent.
  const phoneVisible = messages.some((m) => m.direction === 'in') || consents.length > 0;

  return {
    lead: {
      id: l.id,
      stage: l.stage,
      grade: (l.grade as Grade | null) ?? null,
      fit: l.fitScore,
      engagement: l.engagementScore,
      conversion: l.conversionScore,
      explanation: explanationOf(l.scoreExplanation),
      nextActionAt: l.nextActionAt,
      needsStatus: l.needsStatus,
      analysis: (l.analysis as LeadAnalysis | null) ?? null,
    },
    company: {
      id: co.id,
      name: co.name,
      nameSource: co.nameSource,
      phoneE164: phoneVisible ? co.phoneE164 : null,
      phoneVisible,
      addressText: co.addressText,
      websiteUrl: co.websiteUrl,
      country: co.country,
      city: co.city,
      timezone: co.timezone,
      placeId: co.placeId,
      confirmedAt: co.confirmedAt,
      socialLinks: Array.isArray(co.socialLinks)
        ? (co.socialLinks as unknown[]).filter((x): x is string => typeof x === 'string')
        : [],
    },
    audit:
      auditRow && summary
        ? {
            summary,
            screenshotKey: auditRow.screenshotKey,
            runAt: auditRow.runAt,
            status: auditRow.status,
          }
        : null,
    needs: needs.map((n) => ({
      service: n.service,
      evidence: n.evidence,
      confidence: n.confidence,
      source: n.source,
      ...(n.ruleKey ? { ruleKey: n.ruleKey } : {}),
      ...(n.evidenceRefs.length ? { evidenceRefs: n.evidenceRefs } : {}),
    })),
    scoreHistory: scores.map((s) => ({
      at: s.at,
      fit: s.fit,
      conversion: s.conversion,
      grade: (s.grade as Grade | null) ?? null,
      trigger: s.trigger,
    })),
    thread: messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      at: m.sentAt ?? m.receivedAt ?? new Date(0),
      subject: m.subject,
      text: m.bodyText ?? '',
      classification: (m.classification as ClassifyReplyOutput | null) ?? null,
      nonEnglish: m.nonEnglish,
    })),
    timeline: activities.map((a) => ({
      at: a.at,
      actor: a.actor,
      type: a.type,
      payload: (a.payload as Record<string, unknown> | null) ?? {},
    })),
    contacts: contacts.map((c, i) => ({
      id: c.id,
      email: c.email,
      status: c.status,
      roleAddress: c.roleAddress,
      suppressed: suppressed[i] ?? false,
      sourceUrl: c.emailSourceUrl,
    })),
    drafts: drafts.map((d) => ({
      id: d.id,
      kind: d.kind,
      status: d.status,
      subject: d.subject,
      updatedAt: d.updatedAt,
    })),
    consents: consents.map((c) => ({
      channel: c.channel,
      phoneE164: c.phoneE164,
      grantedAt: c.grantedAt,
    })),
    meetings: meetings.map((m) => ({ startsAt: m.startsAt, source: m.source })),
  };
}

/**
 * A person checked the details. Only fields that are present AND differ from the stored value
 * are written and marked `manual` (so the Places refresh stops overwriting just those).
 * `undefined` means "not touched": a hidden phone is never passed, so it is never overwritten.
 * confirmed_by/at and a details.confirmed activity are always recorded.
 */
export async function confirmCompanyDetails(
  db: DbOrTx,
  a: {
    leadId: string;
    name?: string;
    phoneE164?: string | null;
    addressText?: string | null;
    userId: string;
  },
): Promise<void> {
  await inTx(db, async (tx) => {
    const [l] = await tx
      .select({ companyId: lead.companyId })
      .from(lead)
      .where(eq(lead.id, a.leadId));
    if (!l) throw new Error(`lead not found: ${a.leadId}`);
    const [cur] = await tx.select().from(company).where(eq(company.id, l.companyId));
    if (!cur) throw new Error(`company not found: ${l.companyId}`);
    const set: Partial<typeof company.$inferInsert> = {
      confirmedBy: a.userId,
      confirmedAt: new Date(),
    };
    const changed: string[] = [];
    if (a.name !== undefined && a.name !== cur.name) {
      set.name = a.name;
      set.nameSource = 'manual';
      changed.push('name');
    }
    if (a.phoneE164 !== undefined && a.phoneE164 !== cur.phoneE164) {
      set.phoneE164 = a.phoneE164;
      set.phoneSource = 'manual';
      changed.push('phone');
    }
    if (a.addressText !== undefined && a.addressText !== cur.addressText) {
      set.addressText = a.addressText;
      set.addressSource = 'manual';
      changed.push('address');
    }
    await tx.update(company).set(set).where(eq(company.id, l.companyId));
    await recordActivity(tx, {
      leadId: a.leadId,
      actor: 'user',
      type: ACTIVITY_TYPES.detailsConfirmed,
      payload: { userId: a.userId, changed },
    });
  });
}
