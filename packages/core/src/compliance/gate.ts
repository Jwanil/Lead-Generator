// The compliance gate (AGENTS hard rule 1, ARCHITECTURE §9). Every send calls
// assertSendable() immediately before Mailer.send(); drafting calls checkSendable() with
// stage 'draft'. There are no bypass flags. The gate fails closed: anything missing,
// unknown or malformed blocks.
import { createHash } from 'node:crypto';
import type { DraftKind, LeadStage } from '../domain';
import { UNSUBSCRIBE_LINE } from './footers';
import type { BlockReason, SendableResult, SendContext } from './types';
import {
  addIsoDays,
  isValidTimeZone,
  isWithinSendWindow,
  localParts,
  nextSendWindowStart,
  parseWindow,
  zonedTimeToUtc,
} from './window';

export class NotSendableError extends Error {
  constructor(
    readonly reasons: BlockReason[],
    readonly retryAt: Date | null,
  ) {
    super(`Not sendable: ${reasons.join(', ')}`);
    this.name = 'NotSendableError';
  }
}

/** sha256 hex of `${subject}\n\n${body}` */
export function approvalHash(subject: string, body: string): string {
  return createHash('sha256').update(`${subject}\n\n${body}`, 'utf8').digest('hex');
}

const FAKE_REPLY_OR_FORWARD = /^\s*(re|fwd?|fw)\s*(\[\d+\])?\s*:/i;
const FAKE_FORWARD = /^\s*(fwd?|fw)\s*(\[\d+\])?\s*:/i;
const ALARM_WORDS = /\b(urgent|final notice|invoice|payment due)\b/i;

/**
 * Hard rule 5: no fake "Re:"/"Fwd:" and no alarm wording. A reply may start with "Re:"
 * (it is one), but not with "Fwd:".
 */
export function isDeceptiveSubject(subject: string, kind: DraftKind): boolean {
  if (ALARM_WORDS.test(subject)) return true;
  return kind === 'reply' ? FAKE_FORWARD.test(subject) : FAKE_REPLY_OR_FORWARD.test(subject);
}

/** Reasons that clear on their own with time; only these get a retryAt. */
const TIME_ONLY = new Set<BlockReason>([
  'outside_window',
  'holiday',
  'mailbox_cap',
  'country_cap',
  'campaign_cap',
  'domain_cap',
]);

/** The hard ceiling on new contacts per mailbox per day (ARCHITECTURE §9). */
const MAILBOX_CAP_CEILING = 100;

const LIST_UNSUBSCRIBE = /^<mailto:[^>\s]+>$/;

/** Every element the footer must carry for this recipient. */
function footerRequirements(x: SendContext): (string | null)[] {
  const cd = x.companyDetails;
  const req = [
    UNSUBSCRIBE_LINE,
    cd.legalName,
    cd.postalAddress,
    x.policy?.privacyNoticeUrl ?? cd.privacyNoticeUrl,
  ];
  if (x.company.country === 'IN') {
    req.push(cd.grievanceEmail);
    if (x.contact.emailSourceUrl) req.push(x.contact.emailSourceUrl);
  }
  return req;
}

function hasFooter(footerText: string, x: SendContext): boolean {
  return footerRequirements(x).every((s) => !!s && s.trim() !== '' && footerText.includes(s));
}

export function checkSendable(x: SendContext): SendableResult {
  const r: BlockReason[] = [];
  const d = x.draft;
  const kind: DraftKind = d?.kind ?? 'first_touch';
  const capped = kind !== 'reply';

  if (x.killSwitch !== false) r.push('kill_switch');
  if (!x.mailbox) r.push('no_mailbox');
  else if (x.mailbox.paused) r.push('mailbox_paused');
  if (x.campaign?.status === 'paused') r.push('campaign_paused');
  // An archived campaign is at least as stopped as a paused one: it blocks first touches and
  // follow-ups, but a reply still goes out because the lead wrote to us.
  else if (x.campaign?.status === 'archived' && kind !== 'reply') r.push('campaign_paused');

  const p = x.policy;
  if (!p) r.push('no_policy');
  else {
    if (!p.reviewedAt || !p.reviewedBy) r.push('policy_not_reviewed');
    if (p.tier === 'restricted') r.push('restricted_country');
    if (!p.emailAllowed) r.push('email_not_allowed');
    if (p.requiresConsent && x.contact.consentBasis !== 'consent') r.push('consent_required');
    if (!p.allowSoleTraders && x.company.soleTrader === true) r.push('sole_trader');
  }

  if (x.contact.status !== 'active') r.push('contact_not_active');
  if (x.contact.mxOk === false) r.push('mx_invalid');
  if (x.suppressed.email !== false) r.push('email_suppressed');
  if (x.suppressed.domain !== false) r.push('domain_suppressed');
  if (x.company.country === 'IN' && !x.contact.emailSourceUrl?.trim()) {
    r.push('source_url_missing');
  }

  const okStages: Record<DraftKind, LeadStage[]> = {
    first_touch: [x.stage === 'draft' ? 'qualified' : 'approved_to_contact'],
    follow_up: ['contacted'],
    reply: ['replied', 'meeting_booked', 'proposal_sent'],
  };
  if (!okStages[kind].includes(x.lead.stage)) r.push('wrong_stage');
  if (kind === 'first_touch' && x.lead.otherLeadContacted) r.push('other_lead_contacted');

  const cd = x.companyDetails;
  if (
    !cd.legalName?.trim() ||
    !cd.postalAddress?.trim() ||
    !(p?.privacyNoticeUrl ?? cd.privacyNoticeUrl)?.trim() ||
    (x.company.country === 'IN' && !cd.grievanceEmail?.trim())
  ) {
    r.push('company_details_missing');
  }

  if (d) {
    if (d.language !== 'en') r.push('non_english');
    if (isDeceptiveSubject(d.subject, kind)) r.push('deceptive_subject');
  }

  if (x.stage === 'send') {
    if (!d || d.status !== 'approved') r.push('not_approved');
    if (!d?.reviewerUserId || !d.approvedAt) r.push('reviewer_missing');
    else if (d.reviewerRole !== 'admin' && d.reviewerRole !== 'reviewer') r.push('reviewer_role');

    // What is sent must be exactly the approved subject and body, followed by the footer.
    const c = x.composed;
    let footerText = c?.text ?? '';
    let stale = !!d && d.approvedHash !== approvalHash(d.subject, d.body);
    if (c && d) {
      const prefix = d.body.trimEnd() + '\n\n';
      if (c.subject !== d.subject || !c.text.startsWith(prefix)) stale = true;
      else footerText = c.text.slice(prefix.length);
    }
    if (stale) r.push('approval_stale');
    if (!c || !hasFooter(footerText, x)) r.push('footer_missing');
    if (!c || !LIST_UNSUBSCRIBE.test(c.headers['List-Unsubscribe'] ?? '')) {
      r.push('list_unsubscribe_missing');
    }
  }

  let retryAt: Date | null = null;
  const tz = x.company.timezone;
  if (!isValidTimeZone(tz)) {
    // Review Focus 3: never fall back to server time.
    r.push('unknown_timezone');
  } else if (x.stage === 'send' && p) {
    const window = p.sendWindowLocal;
    let windowOk = !!window && !Number.isNaN(x.now.getTime());
    if (windowOk) {
      try {
        parseWindow(window!);
      } catch {
        windowOk = false;
      }
    }
    if (!windowOk || !p.sendDays.some((n) => n >= 1 && n <= 7)) {
      // A reviewed policy without a usable window or send days never sends; it needs an
      // admin fix, not a retry.
      r.push('outside_window');
    } else {
      const sendWindow = window!;
      const lp = localParts(x.now, tz);
      if (x.holidays.has(lp.isoDate)) r.push('holiday');
      else if (!isWithinSendWindow(x.now, tz, p.sendDays, sendWindow, x.holidays)) {
        r.push('outside_window');
      }
      if (capped) {
        if (
          kind === 'first_touch' &&
          x.mailbox &&
          x.counts.mailboxNewContactsToday >=
            Math.min(MAILBOX_CAP_CEILING, x.mailbox.dailyNewContactCap)
        ) {
          r.push('mailbox_cap');
        }
        if (p.dailyCap != null && x.counts.countrySentToday >= p.dailyCap) r.push('country_cap');
        if (
          x.campaign?.dailySendCap != null &&
          x.counts.campaignSentToday >= x.campaign.dailySendCap
        ) {
          r.push('campaign_cap');
        }
        if (x.counts.domainSentLast24h >= 1) r.push('domain_cap');
      }
      if (r.length && r.every((b) => TIME_ONLY.has(b))) {
        const capHit = r.some((b) => b.endsWith('_cap'));
        const from = capHit ? zonedTimeToUtc(addIsoDays(lp.isoDate, 1), 0, tz) : x.now;
        retryAt = nextSendWindowStart(from, tz, p.sendDays, sendWindow, x.holidays);
      }
    }
  }

  return r.length ? { ok: false, reasons: r, retryAt } : { ok: true };
}

/** throws NotSendableError; the ONLY gate before Mailer.send */
export function assertSendable(ctx: SendContext): void {
  const result = checkSendable(ctx);
  if (!result.ok) throw new NotSendableError(result.reasons, result.retryAt);
}
