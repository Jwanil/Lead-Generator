import type { ContactStatus, DraftKind, DraftStatus, LeadStage, Role } from '../domain';

export interface CompanyDetails {
  legalName: string | null;
  postalAddress: string | null;
  grievanceEmail: string | null;
  privacyNoticeUrl: string | null;
}

export interface CountryPolicyView {
  country: string;
  tier: 'primary' | 'secondary' | 'restricted';
  emailAllowed: boolean;
  requiresConsent: boolean;
  allowSoleTraders: boolean;
  footerTemplateKey: string | null;
  privacyNoticeUrl: string | null;
  sendDays: number[];
  sendWindowLocal: string | null;
  dailyCap: number | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
}

export interface ComposedEmail {
  subject: string;
  text: string;
  headers: Record<string, string>;
}

export type BlockReason =
  | 'kill_switch'
  | 'mailbox_paused'
  | 'campaign_paused'
  | 'no_mailbox'
  | 'no_policy'
  | 'policy_not_reviewed'
  | 'email_not_allowed'
  | 'restricted_country'
  | 'consent_required'
  | 'sole_trader'
  | 'contact_not_active'
  | 'mx_invalid'
  | 'email_suppressed'
  | 'domain_suppressed'
  | 'source_url_missing'
  | 'other_lead_contacted'
  | 'wrong_stage'
  | 'not_approved'
  | 'reviewer_missing'
  | 'reviewer_role'
  | 'approval_stale'
  | 'deceptive_subject'
  | 'footer_missing'
  | 'list_unsubscribe_missing'
  | 'company_details_missing'
  | 'non_english'
  | 'unknown_timezone'
  | 'outside_window'
  | 'holiday'
  | 'mailbox_cap'
  | 'country_cap'
  | 'campaign_cap'
  | 'domain_cap';

export interface SendContext {
  stage: 'draft' | 'send';
  now: Date;
  draft: {
    id: string;
    kind: DraftKind;
    status: DraftStatus;
    subject: string;
    body: string;
    language: string;
    reviewerUserId: string | null;
    reviewerRole: Role | null;
    approvedAt: Date | null;
    approvedHash: string | null;
  } | null;
  contact: {
    email: string;
    status: ContactStatus;
    emailSourceUrl: string | null;
    consentBasis: 'legitimate_interest' | 'consent';
    mxOk: boolean | null;
  };
  company: {
    country: string;
    timezone: string | null;
    domain: string | null;
    soleTrader: boolean | null;
  };
  lead: { id: string; stage: LeadStage; otherLeadContacted: boolean };
  campaign: { status: string; dailySendCap: number | null } | null;
  policy: CountryPolicyView | null;
  mailbox: {
    id: string;
    country: string;
    paused: boolean;
    dailyNewContactCap: number;
    unsubscribeAddress: string;
    fromAddress: string;
  } | null;
  suppressed: { email: boolean; domain: boolean };
  killSwitch: boolean;
  counts: {
    mailboxNewContactsToday: number;
    countrySentToday: number;
    campaignSentToday: number;
    domainSentLast24h: number;
  };
  /** YYYY-MM-DD dates in the recipient's zone */
  holidays: ReadonlySet<string>;
  /** required when stage = 'send' */
  composed: ComposedEmail | null;
  companyDetails: CompanyDetails;
}

export type SendableResult =
  { ok: true } | { ok: false; reasons: BlockReason[]; retryAt: Date | null };
