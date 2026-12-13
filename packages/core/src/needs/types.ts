import type { NeedService } from '../domain';

export type { WebsiteKind } from '../dedupe';
import type { WebsiteKind } from '../dedupe';

export interface NeedSignal {
  service: NeedService;
  evidence: string;
  confidence: number;
  source: 'rule' | 'llm';
  ruleKey?: string;
  evidenceRefs?: string[];
}

export interface AuditSummary {
  status: 'ok' | 'unreachable' | 'robots_blocked';
  https: boolean;
  certValid: boolean | null;
  mobileOk: boolean | null;
  lighthouse: {
    performance: number | null;
    seo: number | null;
    accessibility: number | null;
    bestPractices: number | null;
  } | null;
  copyrightYear: number | null;
  tech: string[];
  oldStack: boolean;
  widgets: {
    booking: boolean;
    scheduling: boolean;
    quoteForm: boolean;
    chat: boolean;
    ecommerce: boolean;
    whatsapp: boolean;
  };
  payments: { upi: boolean; razorpay: boolean; stripe: boolean; paypal: boolean; other: boolean };
  catalogue: boolean;
  forms: { html: number; pdf: number };
  contact: {
    emails: string[];
    contactFormUrl: string | null;
    phoneOnly: boolean;
    whatsappOnly: boolean;
  };
  agencyCredit: string | null;
  siteLanguage: string | null;
}

export interface NeedRuleInput {
  country: string;
  category: string | null;
  placeTypes: string[];
  websiteKind: WebsiteKind;
  websiteUrl: string | null;
  audit: AuditSummary | null;
  /** live Places data, never stored */
  reviews: { count: number | null; slowResponseMentions: number };
  locationsCount: number | null;
  now: Date;
}
