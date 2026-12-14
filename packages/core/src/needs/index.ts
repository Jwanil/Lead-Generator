import type { NeedService, SizeBand } from '../domain';
import type { AnalyzeNeedsOutput, Fact } from '../llm-contracts';
import type { NeedRuleInput, NeedSignal } from './types';

export * from './types';

const APPOINTMENT = {
  types: [
    'dentist',
    'dental_clinic',
    'doctor',
    'medical_clinic',
    'physiotherapist',
    'chiropractor',
    'beauty_salon',
    'hair_salon',
    'nail_salon',
    'barber_shop',
    'spa',
    'veterinary_care',
    'plumber',
    'electrician',
    'roofing_contractor',
    'locksmith',
    'lawyer',
  ],
  words: /\b(clinic|dental|dentist|salon|spa|physio|vet|plumb|electric|hvac|roof|lawyer|law firm)/i,
};
const HOME = {
  types: [
    'plumber',
    'electrician',
    'roofing_contractor',
    'general_contractor',
    'painter',
    'locksmith',
  ],
  words: /\b(hvac|heating|air condition|plumb|roof|electric|contractor)/i,
};
const SHOP = {
  types: [
    'store',
    'clothing_store',
    'furniture_store',
    'electronics_store',
    'jewelry_store',
    'shoe_store',
    'book_store',
    'home_goods_store',
    'gift_shop',
    'florist',
    'bakery',
  ],
  words: /\b(store|shop|boutique|retail|manufacturer|exporter|wholesale)/i,
};
const IN_ORDERS = {
  types: ['restaurant', 'meal_takeaway', 'bakery', 'store'],
  words: /\b(restaurant|caterer|sweets|bakery|manufacturer|exporter|wholesale|store|shop)/i,
};
const is = (i: NeedRuleInput, g: { types: string[]; words: RegExp }): boolean =>
  i.placeTypes.some((t) => g.types.includes(t)) || (i.category ? g.words.test(i.category) : false);

export function runNeedRules(i: NeedRuleInput): NeedSignal[] {
  const out: NeedSignal[] = [];
  const add = (ruleKey: string, service: NeedService, confidence: number, evidence: string) =>
    out.push({ service, confidence, evidence, source: 'rule', ruleKey });
  const a = i.audit;
  const year = i.now.getUTCFullYear();
  if (i.websiteKind === 'none')
    add('no_website', 'website', 0.95, 'No website found on Google Maps or in web search');
  if (i.websiteKind === 'social')
    add('social_only', 'website', 0.85, 'Only a social media page is listed as the website');
  if (i.country === 'IN' && (i.websiteKind === 'whatsapp' || i.websiteKind === 'directory')) {
    add(
      'in_whatsapp_or_directory',
      'website',
      0.9,
      i.websiteKind === 'whatsapp'
        ? 'Only contact is a WhatsApp number'
        : 'Only web presence is a directory listing',
    );
    add(
      'in_whatsapp_automation',
      'automation',
      0.6,
      'Enquiries arrive by WhatsApp with no automation',
    );
  } else if (i.websiteKind === 'directory' || i.websiteKind === 'whatsapp') {
    add('directory_only', 'website', 0.85, 'Only web presence is a directory listing');
  }
  if (a?.status === 'unreachable')
    add('site_down', 'website_redesign', 0.7, 'The website did not load');
  if (a?.status === 'ok') {
    const p = a.lighthouse?.performance;
    if (p != null && p < 50)
      add('slow_site', 'website_redesign', 0.7, `Mobile performance score ${p}/100`);
    if (a.mobileOk === false)
      add('not_mobile', 'website_redesign', 0.8, 'Site is not mobile friendly');
    if (!a.https || a.certValid === false)
      add(
        'no_https',
        'website_redesign',
        0.8,
        a.https ? 'HTTPS certificate is invalid or expired' : 'Site does not use HTTPS',
      );
    if (a.copyrightYear != null && a.copyrightYear <= year - 3)
      add('old_copyright', 'website_redesign', 0.6, `Copyright notice says ${a.copyrightYear}`);
    if (a.oldStack)
      add(
        'old_stack',
        'website_redesign',
        0.55,
        `Built with an old stack (${a.tech.slice(0, 3).join(', ')})`,
      );
    if (is(i, APPOINTMENT) && !a.widgets.booking && !a.widgets.scheduling) {
      add('no_booking', 'booking', 0.75, 'Appointment-based business with no online booking');
      add(
        'no_booking_automation',
        'automation',
        0.5,
        'Appointments are arranged by phone or email',
      );
    }
    if (a.contact.phoneOnly || (a.forms.pdf > 0 && a.forms.html === 0))
      add(
        'manual_contact',
        'automation',
        0.6,
        a.contact.phoneOnly ? 'Contact is by phone only' : 'Forms are PDF downloads',
      );
    if (is(i, SHOP) && !a.widgets.ecommerce) {
      add('no_store', 'ecommerce', 0.75, 'Sells products but has no online store');
      add('no_store_custom', 'custom_software', 0.4, 'Orders are handled outside the website');
    }
    if (
      i.country === 'IN' &&
      is(i, IN_ORDERS) &&
      !a.catalogue &&
      !a.payments.upi &&
      !a.payments.razorpay &&
      (a.contact.phoneOnly || a.contact.whatsappOnly || a.widgets.whatsapp)
    ) {
      add(
        'in_no_catalogue',
        'ecommerce',
        0.65,
        'Orders by phone or WhatsApp with no catalogue or UPI/Razorpay payment link',
      );
      add('in_order_automation', 'automation', 0.55, 'Order taking could be automated');
    }
    if (
      i.country === 'US' &&
      is(i, HOME) &&
      !a.widgets.quoteForm &&
      !a.widgets.scheduling &&
      !a.widgets.booking
    ) {
      add(
        'us_no_quote',
        'booking',
        0.7,
        'No online quote or scheduling for a home-services business',
      );
      add('us_no_quote_automation', 'automation', 0.5, 'Quotes are handled by phone');
      add(
        'us_no_quote_ai',
        'ai_assistant',
        0.4,
        'An assistant could answer quote requests after hours',
      );
    }
  }
  if ((i.reviews.count ?? 0) >= 50 && i.reviews.slowResponseMentions >= 3) {
    add('slow_response', 'ai_assistant', 0.65, 'Several Google reviews mention slow responses');
    add(
      'slow_response_automation',
      'automation',
      0.5,
      'Customers report they could not reach the business',
    );
  }
  if (
    ((i.locationsCount ?? 0) >= 3 || (i.reviews.count ?? 0) >= 500) &&
    (a?.contact.phoneOnly || (a?.forms.pdf ?? 0) > 0 || (a && !a.widgets.booking))
  ) {
    add(
      'scale_manual',
      'agentic_workflow',
      0.55,
      'Large or multi-location business with manual processes',
    );
    add(
      'scale_manual_custom',
      'custom_software',
      0.45,
      'Processes at this size usually need custom tooling',
    );
  }
  return out;
}

/**
 * one per service, max confidence, sorted desc.
 * Implemented in Task 2 (not a stub): Task 5's fitScore calls it in the same wave as Task 4.
 * Task 4 may refine it but must keep this behaviour.
 */
export function mergeNeeds(signals: NeedSignal[]): NeedSignal[] {
  const best = new Map<NeedService, NeedSignal>();
  for (const s of signals) {
    const cur = best.get(s.service);
    if (!cur || s.confidence > cur.confidence) best.set(s.service, s);
  }
  return [...best.values()].sort((a, b) => b.confidence - a.confidence);
}

export function buildFacts(
  i: NeedRuleInput,
  rule: NeedSignal[],
  extra: { reviewSnippets: string[]; openingHours: string | null },
): Fact[] {
  const texts: string[] = [`Website kind: ${i.websiteKind}`];
  const a = i.audit;
  if (a) {
    texts.push(`Audit status: ${a.status}`);
    texts.push(`HTTPS: ${a.https ? 'yes' : 'no'}`);
    texts.push(`Mobile friendly: ${a.mobileOk == null ? 'unknown' : a.mobileOk ? 'yes' : 'no'}`);
    texts.push(`Mobile performance score: ${a.lighthouse?.performance ?? 'unknown'}`);
    texts.push(`Copyright year: ${a.copyrightYear ?? 'unknown'}`);
    texts.push(`Tech: ${a.tech.length ? a.tech.join(', ') : 'unknown'}`);
    const on = (o: Record<string, boolean>) =>
      Object.entries(o)
        .filter(([, v]) => v)
        .map(([k]) => k)
        .join(', ') || 'none';
    texts.push(`Widgets: ${on(a.widgets)}`);
    texts.push(`Payments: ${on(a.payments)}`);
    texts.push(`Forms: ${a.forms.html} HTML, ${a.forms.pdf} PDF`);
    texts.push(
      `Contact: ${a.contact.phoneOnly ? 'phone only' : a.contact.whatsappOnly ? 'WhatsApp only' : a.contact.contactFormUrl ? 'contact form' : 'other'}`,
    );
  }
  for (const r of rule) texts.push(r.evidence);
  if (i.category) texts.push(`Category: ${i.category}`);
  if (extra.openingHours) texts.push(`Opening hours: ${extra.openingHours}`);
  for (const s of extra.reviewSnippets.slice(0, 5)) texts.push(`Review: ${s.slice(0, 300)}`);
  return texts.map((text, n) => ({ id: `F${n + 1}`, text }));
}

export function validateLlmNeeds(
  out: AnalyzeNeedsOutput,
  facts: Fact[],
): {
  kept: NeedSignal[];
  dropped: { service: NeedService; reason: 'no_refs' | 'unknown_ref' | 'empty_evidence' }[];
} {
  const ids = new Set(facts.map((f) => f.id));
  const kept: NeedSignal[] = [];
  const dropped: { service: NeedService; reason: 'no_refs' | 'unknown_ref' | 'empty_evidence' }[] =
    [];
  for (const n of out.needs) {
    const refs = Array.isArray(n.evidence_refs) ? n.evidence_refs : [];
    if (refs.length === 0) dropped.push({ service: n.service, reason: 'no_refs' });
    else if (!refs.every((r) => ids.has(r)))
      dropped.push({ service: n.service, reason: 'unknown_ref' });
    else if (!n.evidence || n.evidence.trim() === '')
      dropped.push({ service: n.service, reason: 'empty_evidence' });
    else {
      const c = Number.isFinite(n.confidence) ? Math.min(1, Math.max(0, n.confidence)) : 0;
      kept.push({
        service: n.service,
        evidence: n.evidence.trim(),
        confidence: c,
        source: 'llm',
        evidenceRefs: [...refs],
      });
    }
  }
  return { kept, dropped };
}

/** found when any confidence >= 0.5 */
export function needsStatus(merged: NeedSignal[]): 'found' | 'no_clear_need' {
  return merged.some((n) => n.confidence >= 0.5) ? 'found' : 'no_clear_need';
}

const BAND_ORDER: SizeBand[] = ['solo', 'small', 'medium', 'large'];

export function sizeBandFrom(reviewCount: number | null, llm: SizeBand | null): SizeBand | null {
  const fromReviews: SizeBand | null =
    reviewCount == null
      ? null
      : reviewCount >= 500
        ? 'large'
        : reviewCount >= 100
          ? 'medium'
          : reviewCount >= 20
            ? 'small'
            : 'solo';
  if (!fromReviews) return llm;
  if (!llm) return fromReviews;
  return BAND_ORDER.indexOf(llm) > BAND_ORDER.indexOf(fromReviews) ? llm : fromReviews;
}

const SLOW_RE =
  /never (answers|picks up)|could(n't| not) reach|no response|slow (to )?respon|didn't (call|get) back|unreachable/i;

export function countSlowResponseMentions(snippets: string[]): number {
  return snippets.filter((s) => SLOW_RE.test(s)).length;
}
