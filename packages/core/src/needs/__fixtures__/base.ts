import type { AuditSummary, NeedRuleInput } from '../types';

export const NOW = new Date('2026-12-13T00:00:00Z');

export function audit(over: Partial<AuditSummary> = {}): AuditSummary {
  return {
    status: 'ok',
    https: true,
    certValid: true,
    mobileOk: true,
    lighthouse: { performance: 90, seo: 90, accessibility: 90, bestPractices: 90 },
    copyrightYear: 2026,
    tech: [],
    oldStack: false,
    widgets: {
      booking: false,
      scheduling: false,
      quoteForm: true,
      chat: false,
      ecommerce: true,
      whatsapp: false,
    },
    payments: { upi: false, razorpay: false, stripe: false, paypal: false, other: false },
    catalogue: true,
    forms: { html: 1, pdf: 0 },
    contact: {
      emails: ['hello@example.example'],
      contactFormUrl: null,
      phoneOnly: false,
      whatsappOnly: false,
    },
    agencyCredit: null,
    siteLanguage: 'en',
    ...over,
  };
}

export function input(over: Partial<NeedRuleInput>): NeedRuleInput {
  return {
    country: 'US',
    category: null,
    placeTypes: [],
    websiteKind: 'own',
    websiteUrl: 'https://site.example',
    audit: audit(),
    reviews: { count: 10, slowResponseMentions: 0 },
    locationsCount: 1,
    now: NOW,
    ...over,
  };
}
