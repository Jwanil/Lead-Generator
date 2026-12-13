import { describe, expect, it } from 'vitest';
import {
  approvalHash,
  assertSendable,
  checkSendable,
  isDeceptiveSubject,
  NotSendableError,
  UNSUBSCRIBE_LINE,
  type BlockReason,
  type SendContext,
} from './index';
import { baseContext, IN_SEND_OK, US_SEND_OK, type Market } from './test-fixtures';

const MARKETS: Market[] = ['IN', 'US'];

function reasons(ctx: SendContext): BlockReason[] {
  const r = checkSendable(ctx);
  return r.ok ? [] : r.reasons;
}

function blocked(ctx: SendContext) {
  const r = checkSendable(ctx);
  if (r.ok) throw new Error('expected the context to be blocked');
  return r;
}

describe.each(MARKETS)('checkSendable base fixture (%s)', (m) => {
  it('passes at the send stage and assertSendable does not throw', () => {
    const ctx = baseContext(m);
    expect(checkSendable(ctx)).toEqual({ ok: true });
    expect(() => assertSendable(ctx)).not.toThrow();
  });

  it('passes at the draft stage for a qualified lead', () => {
    expect(checkSendable(baseContext(m, { stage: 'draft' }))).toEqual({ ok: true });
  });

  it('passes for an approved follow-up and an approved reply', () => {
    expect(checkSendable(baseContext(m, { kind: 'follow_up' }))).toEqual({ ok: true });
    expect(checkSendable(baseContext(m, { kind: 'reply' }))).toEqual({ ok: true });
  });
});

describe.each(MARKETS)('policy (%s)', (m) => {
  it('no policy row -> no_policy', () => {
    const ctx = baseContext(m);
    ctx.policy = null;
    expect(reasons(ctx)).toContain('no_policy');
  });

  it('unreviewed policy -> policy_not_reviewed', () => {
    const a = baseContext(m);
    a.policy!.reviewedAt = null;
    expect(reasons(a)).toEqual(['policy_not_reviewed']);
    const b = baseContext(m);
    b.policy!.reviewedBy = null;
    expect(reasons(b)).toEqual(['policy_not_reviewed']);
  });

  it('emailAllowed=false -> email_not_allowed', () => {
    const ctx = baseContext(m);
    ctx.policy!.emailAllowed = false;
    expect(reasons(ctx)).toEqual(['email_not_allowed']);
  });

  it('restricted tier -> restricted_country', () => {
    const ctx = baseContext(m);
    ctx.policy!.tier = 'restricted';
    expect(reasons(ctx)).toEqual(['restricted_country']);
  });

  it('requiresConsent with legitimate_interest -> consent_required; consent passes', () => {
    const ctx = baseContext(m);
    ctx.policy!.requiresConsent = true;
    expect(reasons(ctx)).toEqual(['consent_required']);
    ctx.contact.consentBasis = 'consent';
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it('sole trader where not allowed -> sole_trader', () => {
    const ctx = baseContext(m);
    ctx.company.soleTrader = true;
    expect(reasons(ctx)).toEqual(['sole_trader']);
    ctx.policy!.allowSoleTraders = true;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });
});

describe('restricted country (DE)', () => {
  it('blocks a German company under a restricted policy', () => {
    const ctx = baseContext('US');
    ctx.company.country = 'DE';
    ctx.company.timezone = 'Europe/Berlin';
    ctx.policy = { ...ctx.policy!, country: 'DE', tier: 'restricted', emailAllowed: false };
    const r = reasons(ctx);
    expect(r).toContain('restricted_country');
    expect(r).toContain('email_not_allowed');
  });
});

describe('IN specifics (hard rule 10)', () => {
  it('emailSourceUrl null -> source_url_missing', () => {
    const ctx = baseContext('IN');
    ctx.contact.emailSourceUrl = null;
    expect(reasons(ctx)).toContain('source_url_missing');
  });

  it('US does not need a source URL', () => {
    const ctx = baseContext('US');
    ctx.contact.emailSourceUrl = null;
    expect(reasons(ctx)).not.toContain('source_url_missing');
  });

  it('the IN composed footer must carry the grievance contact', () => {
    const ctx = baseContext('IN');
    ctx.composed!.text = ctx.composed!.text.replace(
      'Grievance contact: grievance@example.com',
      'Grievance contact: (none)',
    );
    expect(reasons(ctx)).toEqual(['footer_missing']);
  });

  it('a US-style footer is not enough for IN', () => {
    const us = baseContext('US');
    const ctx = baseContext('IN');
    ctx.composed = { ...us.composed!, subject: ctx.draft!.subject };
    ctx.composed.text = ctx.draft!.body + us.composed!.text.slice(us.draft!.body.length);
    expect(reasons(ctx)).toContain('footer_missing');
  });

  it('grievance email is required for IN company details but not for US', () => {
    const inCtx = baseContext('IN');
    inCtx.companyDetails.grievanceEmail = null;
    expect(reasons(inCtx)).toContain('company_details_missing');
    const usCtx = baseContext('US');
    usCtx.companyDetails.grievanceEmail = null;
    expect(checkSendable(usCtx)).toEqual({ ok: true });
  });
});

describe.each(MARKETS)('approval, send stage only (%s)', (m) => {
  it('pending_approval -> not_approved', () => {
    const ctx = baseContext(m);
    ctx.draft!.status = 'pending_approval';
    expect(reasons(ctx)).toEqual(['not_approved']);
  });

  it('reviewerUserId null -> reviewer_missing', () => {
    const ctx = baseContext(m);
    ctx.draft!.reviewerUserId = null;
    expect(reasons(ctx)).toEqual(['reviewer_missing']);
  });

  it('approvedAt null -> reviewer_missing', () => {
    const ctx = baseContext(m);
    ctx.draft!.approvedAt = null;
    expect(reasons(ctx)).toEqual(['reviewer_missing']);
  });

  it('reviewer role sales or viewer -> reviewer_role; admin passes', () => {
    const ctx = baseContext(m);
    ctx.draft!.reviewerRole = 'sales';
    expect(reasons(ctx)).toEqual(['reviewer_role']);
    ctx.draft!.reviewerRole = 'viewer';
    expect(reasons(ctx)).toEqual(['reviewer_role']);
    ctx.draft!.reviewerRole = null;
    expect(reasons(ctx)).toEqual(['reviewer_role']);
    ctx.draft!.reviewerRole = 'admin';
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it('body changed after approval -> approval_stale', () => {
    const ctx = baseContext(m);
    ctx.draft!.body += '\nP.S. one more thing.';
    expect(reasons(ctx)).toContain('approval_stale');
  });

  it('subject changed after approval -> approval_stale', () => {
    const ctx = baseContext(m);
    ctx.draft!.subject = 'A different idea';
    expect(reasons(ctx)).toContain('approval_stale');
  });

  it('approvedHash null -> approval_stale', () => {
    const ctx = baseContext(m);
    ctx.draft!.approvedHash = null;
    expect(reasons(ctx)).toEqual(['approval_stale']);
  });

  it('a composed email that is not the approved draft -> approval_stale', () => {
    const a = baseContext(m);
    a.composed!.text = a.composed!.text.replace(
      'Would a short call',
      'Buy now, would a short call',
    );
    expect(reasons(a)).toEqual(['approval_stale']);
    const b = baseContext(m);
    b.composed!.subject = 'Something else';
    expect(reasons(b)).toEqual(['approval_stale']);
  });

  it('no draft at the send stage -> not_approved and reviewer_missing', () => {
    const ctx = baseContext(m);
    ctx.draft = null;
    const r = reasons(ctx);
    expect(r).toContain('not_approved');
    expect(r).toContain('reviewer_missing');
  });

  it('at the draft stage the approval checks are skipped', () => {
    const ctx = baseContext(m, { stage: 'draft' });
    ctx.draft!.status = 'pending_approval';
    ctx.draft!.reviewerUserId = null;
    ctx.draft!.reviewerRole = 'sales';
    ctx.draft!.approvedAt = null;
    ctx.draft!.approvedHash = null;
    ctx.composed = null;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it('at the draft stage a missing draft is fine (checked before drafting)', () => {
    const ctx = baseContext(m, { stage: 'draft' });
    ctx.draft = null;
    ctx.composed = null;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });
});

describe('approvalHash', () => {
  it('is the sha256 hex of subject, blank line, body', () => {
    // printf 'S\n\nB' | sha256sum
    expect(approvalHash('S', 'B')).toBe(
      'f6c4448ed02b66de44c7c75abfaac28684736929c9a784c2c98bb3df9ff0cc70',
    );
    expect(approvalHash('A quick idea', 'Hello')).toBe(
      'cc92aa07357e36456ad7875bd4137051d45e6b8e8c5f321f34aa5e1d7d313301',
    );
    expect(approvalHash('S', 'B')).not.toBe(approvalHash('S', 'B '));
  });
});

describe.each(MARKETS)('suppression and contact (%s)', (m) => {
  it('suppressed email -> email_suppressed', () => {
    const ctx = baseContext(m);
    ctx.suppressed.email = true;
    expect(reasons(ctx)).toEqual(['email_suppressed']);
  });

  it('suppressed domain -> domain_suppressed', () => {
    const ctx = baseContext(m);
    ctx.suppressed.domain = true;
    expect(reasons(ctx)).toEqual(['domain_suppressed']);
  });

  it.each(['bounced', 'unsubscribed', 'do_not_contact'] as const)(
    'contact %s -> contact_not_active',
    (status) => {
      const ctx = baseContext(m);
      ctx.contact.status = status;
      expect(reasons(ctx)).toEqual(['contact_not_active']);
    },
  );

  it('mxOk=false -> mx_invalid; null (unchecked) passes', () => {
    const ctx = baseContext(m);
    ctx.contact.mxOk = false;
    expect(reasons(ctx)).toEqual(['mx_invalid']);
    ctx.contact.mxOk = null;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it('suppression is also checked at the draft stage', () => {
    const ctx = baseContext(m, { stage: 'draft' });
    ctx.suppressed.email = true;
    expect(reasons(ctx)).toEqual(['email_suppressed']);
  });
});

describe('caps', () => {
  it('US first touch at the mailbox cap -> mailbox_cap, retryAt = next window start', () => {
    const ctx = baseContext('US');
    ctx.counts.mailboxNewContactsToday = 30;
    const r = blocked(ctx);
    expect(r.reasons).toEqual(['mailbox_cap']);
    // Tuesday 2026-12-15 09:00 CST
    expect(r.retryAt?.toISOString()).toBe('2026-12-15T15:00:00.000Z');
  });

  it('IN first touch at the mailbox cap -> mailbox_cap, retryAt = next window start', () => {
    const ctx = baseContext('IN');
    ctx.counts.mailboxNewContactsToday = 30;
    const r = blocked(ctx);
    expect(r.reasons).toEqual(['mailbox_cap']);
    // Tuesday 2026-12-15 10:00 IST
    expect(r.retryAt?.toISOString()).toBe('2026-12-15T04:30:00.000Z');
  });

  it('IN cap reached on a Saturday retries on Monday (Sunday is not a send day)', () => {
    const ctx = baseContext('IN', { now: new Date('2026-12-12T06:30:00Z') });
    ctx.counts.mailboxNewContactsToday = 30;
    const r = blocked(ctx);
    expect(r.reasons).toEqual(['mailbox_cap']);
    expect(r.retryAt?.toISOString()).toBe('2026-12-14T04:30:00.000Z');
  });

  it('mailbox cap never exceeds 100 even if the row says more', () => {
    const ctx = baseContext('US');
    ctx.mailbox!.dailyNewContactCap = 500;
    ctx.counts.mailboxNewContactsToday = 100;
    expect(reasons(ctx)).toEqual(['mailbox_cap']);
    ctx.counts.mailboxNewContactsToday = 99;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it('below the cap passes', () => {
    const ctx = baseContext('US');
    ctx.counts.mailboxNewContactsToday = 29;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it('the mailbox cap counts new contacts only: a follow-up is not mailbox-capped', () => {
    const ctx = baseContext('US', { kind: 'follow_up' });
    ctx.counts.mailboxNewContactsToday = 30;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it.each(MARKETS)('%s domainSentLast24h 1 -> domain_cap with retryAt', (m) => {
    const ctx = baseContext(m);
    ctx.counts.domainSentLast24h = 1;
    const r = blocked(ctx);
    expect(r.reasons).toEqual(['domain_cap']);
    expect(r.retryAt).not.toBeNull();
  });

  it.each(MARKETS)('%s country cap -> country_cap', (m) => {
    const ctx = baseContext(m);
    ctx.counts.countrySentToday = 30;
    expect(reasons(ctx)).toEqual(['country_cap']);
  });

  it.each(MARKETS)('%s campaign cap -> campaign_cap; null cap means no campaign cap', (m) => {
    const ctx = baseContext(m);
    ctx.counts.campaignSentToday = 20;
    expect(reasons(ctx)).toEqual(['campaign_cap']);
    ctx.campaign!.dailySendCap = null;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it.each(MARKETS)('%s reply draft is exempt from every cap', (m) => {
    const ctx = baseContext(m, { kind: 'reply' });
    ctx.counts = {
      mailboxNewContactsToday: 100,
      countrySentToday: 100,
      campaignSentToday: 100,
      domainSentLast24h: 5,
    };
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it.each(MARKETS)('%s reply draft is NOT exempt from approval, suppression or window', (m) => {
    const ctx = baseContext(m, { kind: 'reply' });
    ctx.suppressed.email = true;
    ctx.draft!.status = 'pending_approval';
    ctx.now = new Date(ctx.now.getTime() + 12 * 3600_000); // night-time
    const r = reasons(ctx);
    expect(r).toContain('email_suppressed');
    expect(r).toContain('not_approved');
    expect(r).toContain('outside_window');
  });

  it('several caps are reported together, with retryAt', () => {
    const ctx = baseContext('US');
    ctx.counts = {
      mailboxNewContactsToday: 30,
      countrySentToday: 30,
      campaignSentToday: 20,
      domainSentLast24h: 1,
    };
    const r = blocked(ctx);
    expect(r.reasons).toEqual(['mailbox_cap', 'country_cap', 'campaign_cap', 'domain_cap']);
    expect(r.retryAt?.toISOString()).toBe('2026-12-15T15:00:00.000Z');
  });
});

describe.each(MARKETS)('kill switch and pauses (%s)', (m) => {
  it('kill switch -> kill_switch even with everything else valid', () => {
    const ctx = baseContext(m);
    ctx.killSwitch = true;
    const r = blocked(ctx);
    expect(r.reasons).toEqual(['kill_switch']);
    expect(r.retryAt).toBeNull();
    expect(() => assertSendable(ctx)).toThrow(NotSendableError);
  });

  it('kill switch also blocks a reply and the draft stage', () => {
    const a = baseContext(m, { kind: 'reply' });
    a.killSwitch = true;
    expect(reasons(a)).toEqual(['kill_switch']);
    const b = baseContext(m, { stage: 'draft' });
    b.killSwitch = true;
    expect(reasons(b)).toEqual(['kill_switch']);
  });

  it('mailbox paused -> mailbox_paused', () => {
    const ctx = baseContext(m);
    ctx.mailbox!.paused = true;
    expect(reasons(ctx)).toEqual(['mailbox_paused']);
  });

  it('no mailbox -> no_mailbox', () => {
    const ctx = baseContext(m);
    ctx.mailbox = null;
    expect(reasons(ctx)).toContain('no_mailbox');
  });

  it('campaign paused -> campaign_paused', () => {
    const ctx = baseContext(m);
    ctx.campaign!.status = 'paused';
    expect(reasons(ctx)).toEqual(['campaign_paused']);
  });

  it.each(['first_touch', 'follow_up'] as const)(
    'campaign archived blocks a %s at the draft and send stages',
    (kind) => {
      for (const stage of ['draft', 'send'] as const) {
        const ctx = baseContext(m, { kind, stage });
        ctx.campaign!.status = 'archived';
        const r = blocked(ctx);
        expect(r.reasons).toContain('campaign_paused');
        expect(r.retryAt).toBeNull();
      }
      const ctx = baseContext(m, { kind });
      ctx.campaign!.status = 'archived';
      expect(() => assertSendable(ctx)).toThrow(NotSendableError);
    },
  );

  it('campaign archived lets a reply through at both stages', () => {
    for (const stage of ['draft', 'send'] as const) {
      const ctx = baseContext(m, { kind: 'reply', stage });
      ctx.campaign!.status = 'archived';
      expect(checkSendable(ctx)).toEqual({ ok: true });
    }
  });

  it('no campaign is fine (manual lead)', () => {
    const ctx = baseContext(m);
    ctx.campaign = null;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });
});

describe.each(MARKETS)('lead stage (%s)', (m) => {
  it('first touch needs qualified at draft and approved_to_contact at send', () => {
    const d = baseContext(m, { stage: 'draft' });
    d.lead.stage = 'approved_to_contact';
    expect(reasons(d)).toEqual(['wrong_stage']);
    const s = baseContext(m);
    s.lead.stage = 'qualified';
    expect(reasons(s)).toEqual(['wrong_stage']);
  });

  it('follow-up needs contacted', () => {
    const ctx = baseContext(m, { kind: 'follow_up' });
    ctx.lead.stage = 'replied';
    expect(reasons(ctx)).toEqual(['wrong_stage']);
  });

  it.each(['replied', 'meeting_booked', 'proposal_sent'] as const)('reply allowed at %s', (st) => {
    const ctx = baseContext(m, { kind: 'reply' });
    ctx.lead.stage = st;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it.each(['new', 'contacted', 'won', 'lost', 'disqualified'] as const)(
    'reply at %s -> wrong_stage',
    (st) => {
      const ctx = baseContext(m, { kind: 'reply' });
      ctx.lead.stage = st;
      expect(reasons(ctx)).toEqual(['wrong_stage']);
    },
  );

  it('otherLeadContacted with a first touch -> other_lead_contacted', () => {
    const ctx = baseContext(m);
    ctx.lead.otherLeadContacted = true;
    expect(reasons(ctx)).toEqual(['other_lead_contacted']);
  });

  it('otherLeadContacted does not block a follow-up', () => {
    const ctx = baseContext(m, { kind: 'follow_up' });
    ctx.lead.otherLeadContacted = true;
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });
});

describe('deceptive subjects (hard rule 5)', () => {
  it.each([
    'Re: your website',
    'Fwd: your website',
    'FW: your website',
    'RE : your website',
    '  re:x',
    'Fw:x',
    'FWD :x',
  ])('%j on a first touch -> deceptive_subject', (subject) => {
    expect(isDeceptiveSubject(subject, 'first_touch')).toBe(true);
    expect(isDeceptiveSubject(subject, 'follow_up')).toBe(true);
  });

  it('Re: is allowed on a reply draft', () => {
    expect(isDeceptiveSubject('Re: your question', 'reply')).toBe(false);
    expect(isDeceptiveSubject('RE : your question', 'reply')).toBe(false);
  });

  it.each([
    'URGENT: website issue',
    'Final notice for your domain',
    'Invoice #123',
    'Payment due today',
  ])('%j is deceptive on every kind', (subject) => {
    expect(isDeceptiveSubject(subject, 'first_touch')).toBe(true);
    expect(isDeceptiveSubject(subject, 'reply')).toBe(true);
  });

  it('ordinary subjects pass, including words that merely contain re', () => {
    expect(isDeceptiveSubject('A quick idea for your website', 'first_touch')).toBe(false);
    expect(isDeceptiveSubject('Regarding your booking page', 'first_touch')).toBe(false);
    expect(isDeceptiveSubject('Free website review', 'first_touch')).toBe(false);
  });

  it.each(MARKETS)('%s gate reports deceptive_subject for a fake Re: first touch', (m) => {
    const ctx = baseContext(m);
    const subject = 'Re: your website';
    ctx.draft!.subject = subject;
    ctx.draft!.approvedHash = approvalHash(subject, ctx.draft!.body);
    ctx.composed!.subject = subject;
    expect(reasons(ctx)).toEqual(['deceptive_subject']);
  });
});

describe.each(MARKETS)('content (%s)', (m) => {
  it('composed text without the unsubscribe line -> footer_missing', () => {
    const ctx = baseContext(m);
    ctx.composed!.text = ctx.composed!.text.replace(UNSUBSCRIBE_LINE, '');
    expect(reasons(ctx)).toEqual(['footer_missing']);
  });

  it('composed text without the postal address -> footer_missing', () => {
    const ctx = baseContext(m);
    ctx.composed!.text = ctx.composed!.text.replace(ctx.companyDetails.postalAddress!, '');
    expect(reasons(ctx)).toEqual(['footer_missing']);
  });

  it('composed text without the legal name -> footer_missing', () => {
    const ctx = baseContext(m);
    ctx.composed!.text = ctx.composed!.text.replace(ctx.companyDetails.legalName!, '');
    expect(reasons(ctx)).toEqual(['footer_missing']);
  });

  it('composed text without the privacy URL -> footer_missing', () => {
    const ctx = baseContext(m);
    ctx.composed!.text = ctx.composed!.text.replace(ctx.companyDetails.privacyNoticeUrl!, '');
    expect(reasons(ctx)).toEqual(['footer_missing']);
  });

  it('the policy privacy URL overrides the company one and must be in the footer', () => {
    const ctx = baseContext(m);
    ctx.policy!.privacyNoticeUrl = 'https://example.com/privacy-' + m.toLowerCase();
    expect(reasons(ctx)).toEqual(['footer_missing']);
  });

  it('no composed email at the send stage -> footer_missing and list_unsubscribe_missing', () => {
    const ctx = baseContext(m);
    ctx.composed = null;
    const r = reasons(ctx);
    expect(r).toContain('footer_missing');
    expect(r).toContain('list_unsubscribe_missing');
  });

  it('no List-Unsubscribe header -> list_unsubscribe_missing', () => {
    const ctx = baseContext(m);
    ctx.composed!.headers = {};
    expect(reasons(ctx)).toEqual(['list_unsubscribe_missing']);
  });

  it.each([
    'https://example.com/unsubscribe',
    '<https://example.com/unsubscribe>',
    'mailto:unsubscribe@example.com',
    '<mailto:>',
    '',
  ])('List-Unsubscribe %j -> list_unsubscribe_missing', (value) => {
    const ctx = baseContext(m);
    ctx.composed!.headers = { 'List-Unsubscribe': value };
    expect(reasons(ctx)).toEqual(['list_unsubscribe_missing']);
  });

  it.each(['legalName', 'postalAddress', 'privacyNoticeUrl'] as const)(
    'company detail %s null -> company_details_missing',
    (k) => {
      const ctx = baseContext(m);
      ctx.companyDetails[k] = null;
      expect(reasons(ctx)).toContain('company_details_missing');
    },
  );

  it('company details are checked at the draft stage too', () => {
    const ctx = baseContext(m, { stage: 'draft' });
    ctx.companyDetails.legalName = null;
    expect(reasons(ctx)).toEqual(['company_details_missing']);
  });

  it("draft.language !== 'en' -> non_english", () => {
    const ctx = baseContext(m);
    ctx.draft!.language = 'hi';
    expect(reasons(ctx)).toEqual(['non_english']);
  });
});

describe('several failures and retryAt', () => {
  it('reports every failure, in gate order, with retryAt null when any is not time-only', () => {
    const ctx = baseContext('US');
    ctx.killSwitch = true;
    ctx.suppressed.email = true;
    ctx.counts.domainSentLast24h = 1;
    ctx.draft!.language = 'es';
    ctx.now = new Date('2026-12-14T14:59:00Z'); // 08:59 CST
    const r = blocked(ctx);
    expect(r.reasons).toEqual([
      'kill_switch',
      'email_suppressed',
      'non_english',
      'outside_window',
      'domain_cap',
    ]);
    expect(r.retryAt).toBeNull();
  });

  it('outside_window + domain_cap (both time-only) gives a retryAt on the next day', () => {
    const ctx = baseContext('US', { now: new Date('2026-12-14T14:59:00Z') });
    ctx.counts.domainSentLast24h = 1;
    const r = blocked(ctx);
    expect(r.reasons).toEqual(['outside_window', 'domain_cap']);
    expect(r.retryAt?.toISOString()).toBe('2026-12-15T15:00:00.000Z');
  });

  it('assertSendable throws NotSendableError carrying reasons and retryAt', () => {
    const ctx = baseContext('IN', { now: new Date('2026-12-13T06:30:00Z') }); // Sunday
    let err: unknown;
    try {
      assertSendable(ctx);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(NotSendableError);
    const e = err as NotSendableError;
    expect(e.reasons).toEqual(['outside_window']);
    expect(e.retryAt?.toISOString()).toBe('2026-12-14T04:30:00.000Z');
    expect(e.message).toContain('outside_window');
  });
});

describe('fail closed on malformed configuration', () => {
  it.each(MARKETS)('%s reviewed policy without a send window blocks sending', (m) => {
    const ctx = baseContext(m);
    ctx.policy!.sendWindowLocal = null;
    const r = blocked(ctx);
    expect(r.reasons).toEqual(['outside_window']);
    expect(r.retryAt).toBeNull();
  });

  it.each(MARKETS)('%s malformed send window blocks sending', (m) => {
    const ctx = baseContext(m);
    ctx.policy!.sendWindowLocal = 'all day';
    const r = blocked(ctx);
    expect(r.reasons).toEqual(['outside_window']);
    expect(r.retryAt).toBeNull();
  });

  it.each(MARKETS)('%s policy with no send days never sends', (m) => {
    const ctx = baseContext(m);
    ctx.policy!.sendDays = [];
    const r = blocked(ctx);
    expect(r.reasons).toEqual(['outside_window']);
    expect(r.retryAt).toBeNull();
  });

  it('an invalid clock value blocks sending', () => {
    const ctx = baseContext('US');
    ctx.now = new Date(Number.NaN);
    expect(reasons(ctx)).toContain('outside_window');
  });

  it('send times used in fixtures are inside the window', () => {
    expect(IN_SEND_OK.toISOString()).toBe('2026-12-14T05:30:00.000Z');
    expect(US_SEND_OK.toISOString()).toBe('2026-12-14T16:00:00.000Z');
  });
});
