import { describe, expect, it } from 'vitest';
import { audit, input, NOW } from './__fixtures__/base';
import { inClinic, inExporter, inRestaurant } from './__fixtures__/in';
import { usBoutique, usHvac, usPlumber } from './__fixtures__/us';
import {
  buildFacts,
  countSlowResponseMentions,
  mergeNeeds,
  needsStatus,
  runNeedRules,
  sizeBandFrom,
} from './index';

const find = (sigs: ReturnType<typeof runNeedRules>, service: string) =>
  sigs.find((s) => s.service === service);

describe('runNeedRules', () => {
  it('IN clinic with no website needs a website (0.95)', () => {
    const s = find(runNeedRules(inClinic()), 'website');
    expect(s).toMatchObject({
      confidence: 0.95,
      evidence: 'No website found on Google Maps or in web search',
      source: 'rule',
    });
  });

  it('IN clinic whose website is wa.me gets website 0.9 and automation 0.6', () => {
    const sigs = runNeedRules(
      inClinic({ websiteKind: 'whatsapp', websiteUrl: 'https://wa.me/919800000001' }),
    );
    expect(find(sigs, 'website')?.confidence).toBe(0.9);
    expect(find(sigs, 'automation')?.confidence).toBe(0.6);
  });

  it('IN restaurant with phone/WhatsApp only and no UPI gets ecommerce 0.65 and automation 0.55', () => {
    const sigs = runNeedRules(inRestaurant());
    expect(find(sigs, 'ecommerce')?.confidence).toBe(0.65);
    expect(sigs.find((s) => s.ruleKey === 'in_order_automation')?.confidence).toBe(0.55);
  });

  it('IN restaurant with UPI gets no ecommerce signal', () => {
    const base = inRestaurant();
    const sigs = runNeedRules({
      ...base,
      audit: audit({
        ...base.audit!,
        payments: { upi: true, razorpay: false, stripe: false, paypal: false, other: false },
      }),
    });
    expect(find(sigs, 'ecommerce')).toBeUndefined();
  });

  it('IN exporter without a store gets ecommerce 0.75', () => {
    const sigs = runNeedRules(
      inExporter({
        audit: audit({
          widgets: {
            booking: false,
            scheduling: false,
            quoteForm: true,
            chat: false,
            ecommerce: false,
            whatsapp: false,
          },
        }),
      }),
    );
    expect(find(sigs, 'ecommerce')?.confidence).toBe(0.75);
  });

  it('US plumber with no quote form or scheduling gets booking, automation, ai_assistant', () => {
    const sigs = runNeedRules(usPlumber());
    expect(sigs.find((s) => s.ruleKey === 'us_no_quote')?.confidence).toBe(0.7);
    expect(sigs.find((s) => s.ruleKey === 'us_no_quote_automation')?.confidence).toBe(0.5);
    expect(find(sigs, 'ai_assistant')?.confidence).toBe(0.4);
  });

  it('US plumber with scheduling gets none of those', () => {
    const base = usPlumber();
    const sigs = runNeedRules({
      ...base,
      audit: audit({ widgets: { ...base.audit!.widgets, scheduling: true } }),
    });
    expect(find(sigs, 'booking')).toBeUndefined();
    expect(find(sigs, 'automation')).toBeUndefined();
    expect(find(sigs, 'ai_assistant')).toBeUndefined();
  });

  it('US HVAC and boutique fixtures trigger their category rules', () => {
    const w = (o: object) => ({
      booking: false,
      scheduling: false,
      quoteForm: true,
      chat: false,
      ecommerce: true,
      whatsapp: false,
      ...o,
    });
    const hvac = runNeedRules(usHvac({ audit: audit({ widgets: w({ quoteForm: false }) }) }));
    expect(hvac.find((x) => x.ruleKey === 'us_no_quote')?.confidence).toBe(0.7);
    const shop = runNeedRules(usBoutique({ audit: audit({ widgets: w({ ecommerce: false }) }) }));
    expect(find(shop, 'ecommerce')?.confidence).toBe(0.75);
  });

  it('flags slow, non-mobile and non-https sites', () => {
    const slow = runNeedRules(
      input({
        audit: audit({
          lighthouse: { performance: 34, seo: 1, accessibility: 1, bestPractices: 1 },
        }),
      }),
    );
    expect(slow.find((s) => s.ruleKey === 'slow_site')).toMatchObject({
      confidence: 0.7,
      evidence: 'Mobile performance score 34/100',
    });
    expect(
      find(runNeedRules(input({ audit: audit({ mobileOk: false }) })), 'website_redesign')
        ?.confidence,
    ).toBe(0.8);
    expect(
      find(runNeedRules(input({ audit: audit({ https: false }) })), 'website_redesign')?.confidence,
    ).toBe(0.8);
  });

  it('copyright year 2022 flagged at 0.6, 2024 not', () => {
    const old = runNeedRules(input({ audit: audit({ copyrightYear: 2022 }) }));
    expect(old.find((s) => s.ruleKey === 'old_copyright')).toMatchObject({
      confidence: 0.6,
      evidence: 'Copyright notice says 2022',
    });
    expect(
      runNeedRules(input({ audit: audit({ copyrightYear: 2024 }) })).find(
        (s) => s.ruleKey === 'old_copyright',
      ),
    ).toBeUndefined();
    expect(NOW.getUTCFullYear()).toBe(2026);
  });

  it('appointment category without booking gets booking 0.75 and automation 0.5', () => {
    const sigs = runNeedRules(inClinic({ websiteKind: 'own', audit: audit() }));
    expect(find(sigs, 'booking')?.confidence).toBe(0.75);
    expect(sigs.find((s) => s.ruleKey === 'no_booking_automation')?.confidence).toBe(0.5);
  });

  it('PDF-only forms give automation 0.6', () => {
    const sigs = runNeedRules(input({ audit: audit({ forms: { html: 0, pdf: 2 } }) }));
    expect(find(sigs, 'automation')?.confidence).toBe(0.6);
  });

  it('slow-response reviews: 120 reviews / 4 mentions yes, 30 reviews no', () => {
    const yes = runNeedRules(input({ reviews: { count: 120, slowResponseMentions: 4 } }));
    expect(find(yes, 'ai_assistant')?.confidence).toBe(0.65);
    expect(yes.find((s) => s.ruleKey === 'slow_response_automation')?.confidence).toBe(0.5);
    const no = runNeedRules(input({ reviews: { count: 30, slowResponseMentions: 4 } }));
    expect(find(no, 'ai_assistant')).toBeUndefined();
  });

  it('multi-location phone-only business gets agentic_workflow and custom_software', () => {
    const sigs = runNeedRules(
      input({
        locationsCount: 5,
        audit: audit({
          contact: { emails: [], contactFormUrl: null, phoneOnly: true, whatsappOnly: false },
        }),
      }),
    );
    expect(find(sigs, 'agentic_workflow')?.confidence).toBe(0.55);
    expect(find(sigs, 'custom_software')?.confidence).toBe(0.45);
  });

  it('unreachable site gives website_redesign 0.7; robots_blocked yields no audit rules', () => {
    const down = runNeedRules(input({ audit: audit({ status: 'unreachable' }) }));
    expect(find(down, 'website_redesign')).toMatchObject({
      confidence: 0.7,
      evidence: 'The website did not load',
    });
    expect(
      runNeedRules(
        input({ audit: audit({ status: 'robots_blocked', https: false, mobileOk: false }) }),
      ),
    ).toEqual([]);
  });
});

describe('mergeNeeds / needsStatus', () => {
  it('one row per service, max confidence, sorted desc', () => {
    const m = mergeNeeds(runNeedRules(inClinic({ websiteKind: 'whatsapp' })));
    expect(m.map((s) => s.service)).toEqual(['website', 'automation']);
    expect(m[0]!.confidence).toBeGreaterThanOrEqual(m[1]!.confidence);
  });
  it('found at >= 0.5, otherwise no_clear_need', () => {
    const mk = (confidence: number) => [
      { service: 'website' as const, evidence: 'x', confidence, source: 'rule' as const },
    ];
    expect(needsStatus(mk(0.5))).toBe('found');
    expect(needsStatus(mk(0.49))).toBe('no_clear_need');
    expect(needsStatus([])).toBe('no_clear_need');
  });
});

describe('helpers', () => {
  it('countSlowResponseMentions counts once per snippet', () => {
    expect(
      countSlowResponseMentions(['Never answers the phone', 'great', 'could not reach them']),
    ).toBe(2);
  });
  it('sizeBandFrom', () => {
    expect(sizeBandFrom(650, 'small')).toBe('large');
    expect(sizeBandFrom(40, null)).toBe('small');
    expect(sizeBandFrom(null, 'medium')).toBe('medium');
    expect(sizeBandFrom(5, null)).toBe('solo');
    expect(sizeBandFrom(null, null)).toBeNull();
  });
  it('buildFacts numbers facts F1..Fn in order and truncates reviews', () => {
    const i = inClinic();
    const rule = runNeedRules(i);
    const facts = buildFacts(i, rule, {
      reviewSnippets: ['a'.repeat(400), 'b', 'c', 'd', 'e', 'f'],
      openingHours: 'Mon-Fri 9-5',
    });
    expect(facts.map((f) => f.id)).toEqual(facts.map((_, n) => `F${n + 1}`));
    expect(facts[0]!.text).toBe('Website kind: none');
    const reviews = facts.filter((f) => f.text.startsWith('Review: '));
    expect(reviews).toHaveLength(5);
    expect(reviews[0]!.text).toHaveLength('Review: '.length + 300);
    expect(facts.some((f) => f.text === 'Opening hours: Mon-Fri 9-5')).toBe(true);
  });
});
