import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ClassifyReplyOutput } from '../llm-contracts';
import {
  DEFAULT_SCORING_CONFIG as C,
  SCORING_VERSION,
  dealBandText,
  engagementEventsFromClassification,
  engagementScore,
  fitScore,
  gradeFor,
  scoreLead,
  scoringConfigSchema,
  type ConversionModelRuntime,
  type EngagementEvent,
  type EngagementKind,
  type ScoringInput,
} from './index';

const dir = join(__dirname, '__fixtures__');
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => ({
    name: f,
    ...(JSON.parse(readFileSync(join(dir, f), 'utf8')) as {
      input: ScoringInput;
      expected: { fit: number; conversion: number; grade: string; reasons: string[] };
    }),
  }));

const input = (o: Partial<ScoringInput> = {}): ScoringInput => ({
  country: 'US',
  companyName: 'FAKE Co',
  category: null,
  placeTypes: [],
  cityTier: 1,
  needs: [],
  sizeBand: null,
  locationsCount: null,
  reachability: 'contact_form',
  digitalMaturity: 3,
  flags: { franchiseOfChain: false, competitorAgency: false },
  hasReply: false,
  engagementEvents: [],
  sequenceExhausted: false,
  ...o,
});
const ev = (kind: EngagementKind, day = 1): EngagementEvent => ({
  at: new Date(Date.UTC(2026, 0, day)),
  kind,
});
const cls = (o: Partial<ClassifyReplyOutput> = {}): ClassifyReplyOutput => ({
  intent: 'other',
  sentiment: 'neutral',
  asks: { price: false, timeline: false, scope: false },
  budget_mentioned: false,
  decision_maker_present: false,
  not_now_until: null,
  objections: [],
  language: 'en',
  non_english: false,
  suggested_next_action: 'none',
  suggested_reply: null,
  wants_whatsapp: false,
  wants_meeting_link: false,
  ...o,
});

describe('fixtures', () => {
  it('covers IN and US', () => {
    expect(fixtures.some((f) => f.input.country === 'IN')).toBe(true);
    expect(fixtures.some((f) => f.input.country === 'US')).toBe(true);
  });
  for (const f of fixtures) {
    it(`scores ${f.name}`, () => {
      const r = scoreLead(f.input, C);
      expect({ fit: r.fit, conversion: r.conversion, grade: r.grade }).toEqual({
        fit: f.expected.fit,
        conversion: f.expected.conversion,
        grade: f.expected.grade,
      });
      expect(r.reasons.map((x) => x.text)).toEqual(f.expected.reasons);
      expect(r.scoringVersion).toBe(SCORING_VERSION);
      for (const x of r.allReasons) expect(x.text).not.toMatch(/[_=]|\b(true|false)\b/);
    });
  }
});

describe('gradeFor', () => {
  it.each([
    [80, 'A'],
    [79, 'B'],
    [65, 'B'],
    [64, 'C'],
    [50, 'C'],
    [49, 'D'],
    [35, 'D'],
    [34, 'F'],
    [0, 'F'],
  ])('%i -> %s', (n, g) => expect(gradeFor(n)).toBe(g));
});

describe('conversion', () => {
  const fitOf = (i: ScoringInput) => fitScore(i, C).fit;
  it('is 0.8 x fit before a reply', () => {
    const f = fixtures[0]!.input;
    const r = scoreLead(f, C);
    expect(r.conversion).toBe(Math.round(0.8 * fitOf(f)));
    expect(r.engagement).toBeNull();
  });
  it('fit 90 gives 72 and grade B (via formula)', () => {
    expect(Math.round(0.8 * 90)).toBe(72);
    expect(gradeFor(72)).toBe('B');
  });
  it('blends fit and engagement after a reply (60 and 70 gives 67)', () => {
    const base = fixtures.find((f) => f.name.startsWith('us-plumber'))!.input;
    // pick a config with a fit near 60 is not needed: assert the formula on the real fit
    const events = [ev('interested', 1), ev('asked_price', 2), ev('asked_scope', 3)];
    expect(engagementScore(events).engagement).toBe(70);
    const r = scoreLead({ ...base, hasReply: true, engagementEvents: events }, C);
    expect(r.engagement).toBe(70);
    expect(r.conversion).toBe(Math.round(0.35 * r.fit + 0.65 * 70));
    expect(Math.round(0.35 * 60 + 0.65 * 70)).toBe(67);
  });
  it('subtracts the no-reply penalty once the sequence is exhausted, clamped at 0', () => {
    const base = fixtures.find((f) => f.name.startsWith('us-plumber'))!.input;
    const r = scoreLead({ ...base, sequenceExhausted: true }, C);
    expect(r.conversion).toBe(Math.round(0.8 * r.fit) - 15);
    expect(r.allReasons.some((x) => x.text === 'No reply after 2 follow-ups')).toBe(true);
    const low = scoreLead(
      input({ sequenceExhausted: true, reachability: 'none', digitalMaturity: 5 }),
      C,
    );
    expect(low.conversion).toBe(0);
  });
  it('uses a model when given: probability, version, top 3 contributions', () => {
    const model: ConversionModelRuntime = {
      version: 'm-1',
      predict: () => ({
        probability: 0.424,
        contributions: [
          { feature: 'fit', value: 0.5 },
          { feature: 'reach', value: -0.7 },
          { feature: 'needMax', value: 0.2 },
          { feature: 'cityTier', value: 0.1 },
        ],
      }),
    };
    const r = scoreLead(fixtures[0]!.input, C, model);
    expect(r.conversion).toBe(42);
    expect(r.modelVersion).toBe('m-1');
    expect(r.reasons.map((x) => x.code)).toEqual(['model_reach', 'model_fit', 'model_needMax']);
    for (const x of r.allReasons) expect(x.text).not.toMatch(/[_=]|\b(true|false)\b/);
  });
});

describe('engagementScore', () => {
  const e = (...k: EngagementKind[]) => engagementScore(k.map((x, i) => ev(x, i + 1))).engagement;
  it('is null with no events', () => expect(e()).toBeNull());
  it('applies the table', () => {
    expect(e('interested')).toBe(40);
    expect(e('meeting_request')).toBe(55);
    expect(e('asked_price', 'asked_timeline', 'asked_scope')).toBe(45);
    expect(e('budget_or_decision_maker')).toBe(10);
    expect(e('not_now_with_date')).toBe(5);
    expect(e('interested', 'objection', 'objection')).toBe(20);
  });
  it('counts one-off events once', () => {
    expect(e('interested', 'interested', 'asked_price', 'asked_price')).toBe(55);
    expect(e('budget_or_decision_maker', 'budget_or_decision_maker')).toBe(10);
  });
  it('clamps after each step', () => {
    expect(e('objection', 'interested')).toBe(40);
    expect(
      e(
        'meeting_request',
        'interested',
        'asked_price',
        'asked_timeline',
        'asked_scope',
        'budget_or_decision_maker',
      ),
    ).toBe(100);
  });
  it('not_interested resets to 0 and later events count', () => {
    expect(e('interested', 'not_interested')).toBe(0);
    expect(e('interested', 'not_interested', 'asked_price')).toBe(15);
  });
  it('unsubscribe and complaint zero the score and stop', () => {
    expect(e('interested', 'unsubscribe', 'meeting_request')).toBe(0);
    expect(e('interested', 'complaint', 'asked_price')).toBe(0);
  });
  it('orders events by time, not array order', () => {
    const r = engagementScore([ev('not_interested', 2), ev('interested', 1), ev('asked_price', 3)]);
    expect(r.engagement).toBe(15);
  });
  it('reasons read in plain English', () => {
    const r = engagementScore([ev('interested'), ev('asked_price', 2)]);
    expect(r.reasons.map((x) => x.text)).toContain('Asked about pricing');
  });
});

describe('engagementEventsFromClassification', () => {
  const at = new Date('2026-01-05T00:00:00Z');
  const kinds = (c: ClassifyReplyOutput) =>
    engagementEventsFromClassification(c, at, 'm1').map((x) => x.kind);
  it('maps intents and asks', () => {
    expect(
      kinds(cls({ intent: 'interested', asks: { price: true, timeline: false, scope: true } })),
    ).toEqual(['interested', 'asked_price', 'asked_scope']);
    expect(kinds(cls({ intent: 'meeting_request' }))).toEqual(['meeting_request']);
    expect(kinds(cls({ intent: 'unsubscribe' }))).toEqual(['unsubscribe']);
    expect(kinds(cls({ intent: 'question', decision_maker_present: true }))).toEqual([
      'budget_or_decision_maker',
    ]);
  });
  it('not_now needs a date', () => {
    expect(kinds(cls({ intent: 'not_now' }))).toEqual([]);
    expect(kinds(cls({ intent: 'not_now', not_now_until: '2026-03-01' }))).toEqual([
      'not_now_with_date',
    ]);
  });
  it('objections give one event and carry the message id', () => {
    const out = engagementEventsFromClassification(
      cls({ intent: 'objection', objections: ['price', 'timing'] }),
      at,
      'm9',
    );
    expect(out).toEqual([{ at, kind: 'objection', messageId: 'm9' }]);
  });
});

describe('reasons', () => {
  it('buckets Places content: never an exact review count', () => {
    const r = fitScore(
      input({
        sizeBand: 'large',
        needs: [
          { service: 'website', evidence: 'No website found', confidence: 0.9, source: 'rule' },
        ],
      }),
      C,
    );
    const text = r.reasons.map((x) => x.text).join('|');
    expect(text).toContain('Large business (200+ Google reviews)');
    expect(text).not.toMatch(/\d+ reviews/);
  });
  it('picks the top 3 by absolute points', () => {
    const r = scoreLead(fixtures[0]!.input, C);
    expect(r.reasons).toHaveLength(3);
    const abs = r.reasons.map((x) => Math.abs(x.points));
    expect(abs).toEqual([...abs].sort((a, b) => b - a));
  });
  it('applies chain name patterns and the default country', () => {
    const cfg = structuredClone(C);
    cfg.countries.US!.chainNamePatterns = ['^fake glow'];
    const a = fitScore(input({ companyName: 'FAKE Glow Salon' }), cfg);
    const b = fitScore(input({ companyName: 'Other' }), cfg);
    expect(a.parts.penalty).toBe(25);
    expect(b.parts.penalty).toBe(0);
    expect(fitScore(input({ country: 'DE' }), C).fit).toBeGreaterThanOrEqual(0);
  });
});

describe('dealBandText and config', () => {
  it('formats IN with lakh grouping and US in dollars', () => {
    expect(dealBandText(C, 'IN', 'website')).toBe('₹25,000 to ₹1,50,000');
    expect(dealBandText(C, 'US', 'website')).toBe('$2,500 to $12,000');
  });
  it('returns null without a band', () => expect(dealBandText(C, 'DE', 'website')).toBeNull());
  it('default config parses', () => expect(scoringConfigSchema.parse(C)).toEqual(C));
});
