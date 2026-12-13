// Test fixtures for the compliance tests (imported only by *.test.ts files).
// Fake details only: example.com / *.example addresses.
import type { DraftKind, LeadStage } from '../domain';
import { approvalHash, composeOutbound, nationalHolidays } from './index';
import type { CompanyDetails, CountryPolicyView, SendContext } from './types';

export type Market = 'IN' | 'US';

export const DETAILS: CompanyDetails = {
  legalName: 'Example Outreach Services LLP',
  postalAddress: '1 Example Road, Navrangpura, Ahmedabad 380009, India',
  grievanceEmail: 'grievance@example.com',
  privacyNoticeUrl: 'https://example.com/privacy',
};

export const TZ: Record<Market, string> = { IN: 'Asia/Kolkata', US: 'America/Chicago' };

export function policyFor(country: Market): CountryPolicyView {
  const common = {
    tier: 'primary' as const,
    emailAllowed: true,
    requiresConsent: false,
    allowSoleTraders: false,
    privacyNoticeUrl: null,
    dailyCap: 30,
    reviewedBy: '00000000-0000-4000-8000-000000000001',
    reviewedAt: new Date('2026-11-01T00:00:00Z'),
  };
  return country === 'IN'
    ? {
        ...common,
        country: 'IN',
        footerTemplateKey: 'footer_in_en',
        sendDays: [1, 2, 3, 4, 5, 6],
        sendWindowLocal: '10:00-18:00',
      }
    : {
        ...common,
        country: 'US',
        footerTemplateKey: 'footer_us_en',
        sendDays: [1, 2, 3, 4, 5],
        sendWindowLocal: '09:00-17:00',
      };
}

export function holidaysFor(country: Market): Set<string> {
  return new Set([2026, 2027].flatMap((y) => nationalHolidays(country, y)).map((h) => h.date));
}

/** Monday 2026-12-14, inside the window: 11:00 IST and 10:00 CST. */
export const IN_SEND_OK = new Date('2026-12-14T05:30:00Z');
export const US_SEND_OK = new Date('2026-12-14T16:00:00Z');

const STAGE_FOR: Record<DraftKind, LeadStage> = {
  first_touch: 'approved_to_contact',
  follow_up: 'contacted',
  reply: 'replied',
};

/**
 * A context that passes every check: reviewed policy, approved first-touch draft with a
 * matching hash, an active contact with MX, zero counts, inside the window, and a composed
 * email built by composeOutbound. Tests change one thing and look for its reason.
 */
export function baseContext(
  country: Market,
  o: { now?: Date; stage?: 'draft' | 'send'; kind?: DraftKind } = {},
): SendContext {
  const stage = o.stage ?? 'send';
  const kind = o.kind ?? 'first_touch';
  const policy = policyFor(country);
  const subject =
    kind === 'reply' ? 'Re: Your question about booking' : 'A quick idea for your website';
  const body =
    'Hello,\n\nWe noticed your site has no online booking. We build simple booking pages.\n\nWould a short call next week be useful?';
  const n = country === 'IN' ? 1 : 2;
  const email = `info@sample-business-${n}.example`;
  const sourceUrl = `https://sample-business-${n}.example/contact`;
  const unsubscribeAddress = `unsubscribe-${country.toLowerCase()}@example.com`;
  const leadStage: LeadStage =
    kind === 'first_touch' && stage === 'draft' ? 'qualified' : STAGE_FOR[kind];
  return {
    stage,
    now: o.now ?? (country === 'IN' ? IN_SEND_OK : US_SEND_OK),
    draft: {
      id: 'draft-1',
      kind,
      status: 'approved',
      subject,
      body,
      language: 'en',
      reviewerUserId: 'reviewer-1',
      reviewerRole: 'reviewer',
      approvedAt: new Date('2026-12-13T12:00:00Z'),
      approvedHash: approvalHash(subject, body),
    },
    contact: {
      email,
      status: 'active',
      emailSourceUrl: sourceUrl,
      consentBasis: 'legitimate_interest',
      mxOk: true,
    },
    company: {
      country,
      timezone: TZ[country],
      domain: `sample-business-${n}.example`,
      soleTrader: false,
    },
    lead: { id: 'lead-1', stage: leadStage, otherLeadContacted: false },
    campaign: { status: 'active', dailySendCap: 20 },
    policy,
    mailbox: {
      id: country.toLowerCase(),
      country,
      paused: false,
      dailyNewContactCap: 30,
      unsubscribeAddress,
      fromAddress: `outreach-${country.toLowerCase()}@example.com`,
    },
    suppressed: { email: false, domain: false },
    killSwitch: false,
    counts: {
      mailboxNewContactsToday: 0,
      countrySentToday: 0,
      campaignSentToday: 0,
      domainSentLast24h: 0,
    },
    holidays: holidaysFor(country),
    composed: composeOutbound({
      subject,
      body,
      policy,
      companyDetails: DETAILS,
      mailbox: { unsubscribeAddress },
      contactEmail: email,
      sourceUrl,
    }),
    companyDetails: { ...DETAILS },
  };
}
