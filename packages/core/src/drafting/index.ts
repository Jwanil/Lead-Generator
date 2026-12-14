// @leadgen/core/drafting: validation of LLM drafts, contact choice and follow-up timing. Pure.
import {
  addBusinessDays,
  isDeceptiveSubject,
  isValidTimeZone,
  UNSUBSCRIBE_LINE,
} from '../compliance';
import type { ContactStatus, DraftKind, NeedService } from '../domain';
import type { DraftOutput, Fact } from '../llm-contracts';

/** Decision: first touch 120 (AGENTS), follow-ups 90, replies 150 (they may answer a price question). */
export const WORD_LIMITS: Record<DraftKind, number> = {
  first_touch: 120,
  follow_up: 90,
  reply: 150,
};

export type DraftProblem =
  | 'too_long'
  | 'no_evidence'
  | 'too_many_findings'
  | 'unknown_ref'
  | 'offer_not_in_needs'
  | 'contains_footer'
  | 'contains_link'
  | 'placeholder_left'
  | 'deceptive_subject'
  | 'empty';

export function wordCount(text: string): number {
  const t = text.trim();
  return t === '' ? 0 : t.split(/\s+/).length;
}

const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi;
const PLACEHOLDER_RE = /\[[^\]\n]+\]|\{\{|<[a-z][^>\n]*>/i;
const trimUrl = (u: string) => u.replace(/[.,;:!?]+$/, '').toLowerCase();

export function validateDraft(
  out: DraftOutput,
  a: {
    kind: DraftKind;
    facts: Fact[];
    allowedOffers: NeedService[];
    meetingLinkUrl: string | null;
  },
): { ok: true } | { ok: false; problems: DraftProblem[] } {
  if (out.subject.trim() === '' || out.body.trim() === '') {
    return { ok: false, problems: ['empty'] };
  }
  const p: DraftProblem[] = [];
  if (wordCount(out.body) > WORD_LIMITS[a.kind]) p.push('too_long');

  const refs = out.evidence_refs;
  if (a.kind !== 'reply') {
    if (refs.length === 0) p.push('no_evidence');
    // The prompt asks for exactly one observation; two is the most we accept.
    if (refs.length > 2) p.push('too_many_findings');
  }
  const known = new Set(a.facts.map((f) => f.id));
  if (refs.some((r) => !known.has(r))) p.push('unknown_ref');
  if (!a.allowedOffers.includes(out.offer)) p.push('offer_not_in_needs');

  if (out.body.includes(UNSUBSCRIBE_LINE) || /unsubscribe/i.test(out.body)) {
    p.push('contains_footer');
  }
  const meeting = a.meetingLinkUrl ? trimUrl(a.meetingLinkUrl) : null;
  if ((out.body.match(URL_RE) ?? []).some((u) => trimUrl(u) !== meeting)) p.push('contains_link');
  if (PLACEHOLDER_RE.test(out.body) || PLACEHOLDER_RE.test(out.subject)) {
    p.push('placeholder_left');
  }
  if (isDeceptiveSubject(out.subject, a.kind)) p.push('deceptive_subject');
  return p.length ? { ok: false, problems: p } : { ok: true };
}

export interface ContactOption {
  id: string;
  email: string;
  status: ContactStatus;
  roleAddress: boolean;
  mxOk: boolean | null;
  emailSourceUrl: string | null;
  suppressed: boolean;
}

/**
 * The best contact to write to: active, not suppressed, MX not known bad, not excluded, and
 * for IN a recorded source URL. Role addresses first, then verified MX, then input order.
 */
export function pickContact(
  contacts: ContactOption[],
  country: string,
  excludeIds: string[] = [],
): ContactOption | null {
  const isIn = country.trim().toUpperCase() === 'IN';
  const rank = (c: ContactOption) => (c.roleAddress ? 2 : 0) + (c.mxOk === true ? 1 : 0);
  const eligible = contacts
    .map((c, i) => ({ c, i }))
    .filter(
      ({ c }) =>
        c.status === 'active' &&
        !c.suppressed &&
        c.mxOk !== false &&
        !excludeIds.includes(c.id) &&
        (!isIn || !!c.emailSourceUrl?.trim()),
    );
  eligible.sort((x, y) => rank(y.c) - rank(x.c) || x.i - y.i);
  return eligible[0]?.c ?? null;
}

/** Follow-up 1 is due 4 business days after the first touch, follow-up 2 after 10. */
export function followUpDue(
  firstTouchSentAt: Date,
  n: 1 | 2,
  tz: string,
  sendDays: number[],
  holidays: ReadonlySet<string>,
): Date {
  if (!isValidTimeZone(tz)) throw new RangeError(`Invalid time zone: ${tz}`);
  return addBusinessDays(firstTouchSentAt, n === 1 ? 4 : 10, tz, sendDays, holidays);
}

/** The sequence is over 5 business days after follow-up 2 went out. */
export function sequenceExhaustedAt(
  followUp2SentAt: Date,
  tz: string,
  sendDays: number[],
  holidays: ReadonlySet<string>,
): Date {
  if (!isValidTimeZone(tz)) throw new RangeError(`Invalid time zone: ${tz}`);
  return addBusinessDays(followUp2SentAt, 5, tz, sendDays, holidays);
}
