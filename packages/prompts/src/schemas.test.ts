import { describe, expect, it } from 'vitest';
import { analyzeNeedsV1Schema, classifyReplyV1Schema, draftV1Schema } from './schemas';

const classifyOk = {
  intent: 'interested',
  sentiment: 'positive',
  asks: { price: true, timeline: false, scope: false },
  budget_mentioned: false,
  decision_maker_present: true,
  not_now_until: null,
  objections: [],
  language: 'en',
  non_english: false,
  suggested_next_action: 'reply',
  suggested_reply: { subject: 'Re: your website', body: 'Thanks for getting back to us.' },
  wants_whatsapp: false,
  wants_meeting_link: true,
};

describe('analyzeNeedsV1Schema', () => {
  const ok = {
    needs: [{ service: 'website', evidence: 'No website', evidence_refs: ['F1'], confidence: 0.9 }],
    business_size_estimate: 'small',
    digital_maturity: 2,
    best_angle: 'A first website',
    do_not_contact_reason: null,
  };
  it('accepts a valid output', () => expect(analyzeNeedsV1Schema.parse(ok)).toEqual(ok));
  it('rejects confidence outside 0..1, bad refs and extra keys', () => {
    const need = ok.needs[0]!;
    expect(() =>
      analyzeNeedsV1Schema.parse({ ...ok, needs: [{ ...need, confidence: 1.2 }] }),
    ).toThrow();
    expect(() =>
      analyzeNeedsV1Schema.parse({ ...ok, needs: [{ ...need, evidence_refs: ['X1'] }] }),
    ).toThrow();
    expect(() => analyzeNeedsV1Schema.parse({ ...ok, digital_maturity: 6 })).toThrow();
    expect(() => analyzeNeedsV1Schema.parse({ ...ok, send_now: true })).toThrow();
  });
});

describe('draftV1Schema', () => {
  const ok = { subject: 'Your website', body: 'Hello', evidence_refs: ['F2'], offer: 'website' };
  it('accepts a valid output', () => expect(draftV1Schema.parse(ok)).toEqual(ok));
  it('caps subject at 120 and body at 2000 characters', () => {
    expect(() => draftV1Schema.parse({ ...ok, subject: 'x'.repeat(121) })).toThrow();
    expect(() => draftV1Schema.parse({ ...ok, body: 'x'.repeat(2001) })).toThrow();
    expect(() => draftV1Schema.parse({ ...ok, offer: 'seo' })).toThrow();
  });
});

describe('classifyReplyV1Schema', () => {
  it('accepts a valid output', () =>
    expect(classifyReplyV1Schema.parse(classifyOk)).toEqual(classifyOk));
  it('rejects an unknown intent and a non-ISO not_now_until', () => {
    expect(() => classifyReplyV1Schema.parse({ ...classifyOk, intent: 'buy' })).toThrow();
    expect(() => classifyReplyV1Schema.parse({ ...classifyOk, not_now_until: 'March' })).toThrow();
    expect(
      classifyReplyV1Schema.parse({ ...classifyOk, not_now_until: '2027-03-01' }).not_now_until,
    ).toBe('2027-03-01');
  });
});
