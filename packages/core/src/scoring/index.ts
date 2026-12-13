// Scoring and grading (ARCHITECTURE §8). Pure: no I/O, no clock. Constants below are the Task 2
// values, shared with Settings and Task 9.
import type { Grade, NeedService, Reason } from '../domain';
import { formatMoney, type CurrencyCode } from '../format';
import { mergeNeeds } from '../needs';
import type { ClassifyReplyOutput } from '../llm-contracts';
import type {
  ConversionFeatures,
  ConversionModelRuntime,
  CountryScoring,
  EngagementEvent,
  EngagementKind,
  ScoreResult,
  ScoringConfig,
  ScoringInput,
} from './types';

export * from './types';

export const SCORING_VERSION = '1.0.0';

const band = (low: number, high: number) => ({ low, high });

const IN_SCORING: CountryScoring = {
  currency: 'INR',
  categoryValues: {
    dental: 0.8,
    dentist: 0.8,
    clinic: 0.8,
    doctor: 0.75,
    hospital: 0.85,
    coaching: 0.7,
    school: 0.7,
    'real estate': 0.8,
    real_estate_agency: 0.8,
    restaurant: 0.5,
    manufacturer: 0.9,
    exporter: 0.9,
    salon: 0.5,
    gym: 0.55,
    hotel: 0.7,
  },
  cityTierMultiplier: { '1': 1, '2': 0.85, '3': 0.7 },
  dealBands: {
    website: band(25_000, 150_000),
    website_redesign: band(40_000, 200_000),
    booking: band(15_000, 75_000),
    automation: band(50_000, 300_000),
    ai_assistant: band(60_000, 400_000),
    agentic_workflow: band(200_000, 1_500_000),
    ecommerce: band(75_000, 500_000),
    custom_software: band(300_000, 2_500_000),
    seo_local: band(10_000, 50_000),
  },
  chainNamePatterns: [],
};

const US_SCORING: CountryScoring = {
  currency: 'USD',
  categoryValues: {
    dentist: 0.9,
    dental: 0.9,
    hvac: 0.85,
    plumber: 0.8,
    roofing: 0.85,
    lawyer: 0.95,
    law: 0.95,
    electrician: 0.8,
    chiropractor: 0.8,
    salon: 0.5,
    'real estate': 0.8,
    real_estate_agency: 0.8,
    restaurant: 0.5,
  },
  cityTierMultiplier: { '1': 1, '2': 0.85 },
  dealBands: {
    website: band(2_500, 12_000),
    website_redesign: band(4_000, 20_000),
    booking: band(1_500, 8_000),
    automation: band(5_000, 25_000),
    ai_assistant: band(6_000, 30_000),
    agentic_workflow: band(20_000, 100_000),
    ecommerce: band(8_000, 40_000),
    custom_software: band(25_000, 150_000),
    seo_local: band(1_000, 5_000),
  },
  chainNamePatterns: [],
};

/**
 * Decision (Task 5): placeholders with the right shape and ordering, for sales to review in the
 * Settings UI. A config change bumps the stored version; a formula change bumps SCORING_VERSION.
 */
export const DEFAULT_SCORING_CONFIG: ScoringConfig = {
  version: SCORING_VERSION,
  weights: { need: 40, pay: 30, reach: 15, maturity: 15 },
  serviceValue: {
    custom_software: 1.0,
    agentic_workflow: 0.9,
    automation: 0.8,
    ai_assistant: 0.8,
    ecommerce: 0.75,
    booking: 0.7,
    website_redesign: 0.65,
    website: 0.6,
    seo_local: 0.5,
  },
  sizeScore: { solo: 0.2, small: 0.5, medium: 0.8, large: 1.0 },
  reachPoints: { role_email: 15, personal_email: 12, contact_form: 7, phone_only: 2, none: 0 },
  maturityWebsite: [15, 12, 7, 3, 0],
  maturityAutomation: [4, 9, 15, 12, 6],
  penalties: { chain: 25, competitorAgency: 15 },
  noReplyPenalty: 15,
  countries: {
    IN: IN_SCORING,
    US: US_SCORING,
    default: {
      currency: 'USD',
      categoryValues: {},
      cityTierMultiplier: {},
      dealBands: {},
      chainNamePatterns: [],
    },
  },
};

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const r1 = (n: number) => Math.round(n * 10) / 10;
const plain = (s: string) => s.replace(/[_=]/g, ' ').replace(/\s+/g, ' ').trim();
const sentence = (s: string) => {
  const t = plain(s);
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const SIZE_REASON: Record<string, string> = {
  large: 'Large business (200+ Google reviews)',
  medium: 'Mid-sized business (50 to 200 Google reviews)',
  small: 'Small business (under 50 Google reviews)',
  solo: 'Very small, owner-run business',
};

export function fitScore(
  i: ScoringInput,
  c: ScoringConfig,
): {
  fit: number;
  reasons: Reason[];
  parts: { need: number; pay: number; reach: number; maturity: number; penalty: number };
} {
  const cc = c.countries[i.country] ?? c.countries.default;
  const reasons: Reason[] = [];
  const add = (code: string, text: string, points: number, params?: Reason['params']) => {
    const p = r1(points);
    if (p !== 0) reasons.push({ code, text, points: p, ...(params ? { params } : {}) });
  };

  const needs = mergeNeeds(i.needs);
  const vals = needs.map((n) => n.confidence * c.serviceValue[n.service]);
  const need =
    c.weights.need *
    (0.6 * Math.max(0, ...vals) + 0.4 * Math.min(1, vals.reduce((s, v) => s + v, 0) / 2));
  const topNeed = needs[0];
  if (topNeed) {
    add('need', sentence(topNeed.evidence), need, { service: topNeed.service });
  }

  const cat = (i.category ?? '').toLowerCase();
  const key = Object.keys(cc.categoryValues)
    .filter((k) => cat.includes(k) || i.placeTypes.includes(k))
    .sort((a, b) => b.length - a.length)[0];
  const catValue = key ? cc.categoryValues[key]! : 0.5;
  const size = i.sizeBand ? c.sizeScore[i.sizeBand] : 0.4;
  const loc =
    i.locationsCount == null ? 0.3 : i.locationsCount >= 5 ? 1 : i.locationsCount >= 2 ? 0.7 : 0.3;
  const tier = i.cityTier == null ? 1 : (cc.cityTierMultiplier[String(i.cityTier)] ?? 1);
  const payW = c.weights.pay;
  const pay = payW * (0.5 * catValue + 0.3 * size + 0.2 * loc) * tier;

  if (key) {
    const label = plain(key);
    add(
      'category',
      catValue >= 0.75
        ? `${sentence(label)} businesses usually have budget for this`
        : catValue < 0.6
          ? `${sentence(label)} businesses usually have a smaller budget`
          : `${sentence(label)} businesses are a reasonable fit`,
      payW * 0.5 * (catValue - 0.5) * tier,
    );
  }
  if (i.sizeBand) {
    add('size', SIZE_REASON[i.sizeBand]!, payW * 0.3 * (size - 0.4) * tier);
  }
  if (i.locationsCount != null && i.locationsCount >= 2) {
    add(
      'locations',
      `Runs ${i.locationsCount >= 5 ? '5 or more' : 'several'} locations`,
      payW * 0.2 * (loc - 0.3) * tier,
    );
  }
  if (tier < 1)
    add(
      'city_tier',
      'Smaller city, so budgets tend to be lower',
      payW * (0.5 * catValue + 0.3 * size + 0.2 * loc) * (tier - 1),
    );

  const reach = c.reachPoints[i.reachability];
  const reachText: Record<string, string> = {
    role_email: 'Public business email found',
    personal_email: 'Personal email found for the owner',
    contact_form: 'Contact form only, no public email',
    phone_only: 'Phone only, no public email',
    none: 'No way to reach them found',
  };
  add('reach', reachText[i.reachability]!, reach - c.reachPoints.contact_form);

  const top = topNeed?.service;
  const websiteish = !top || top === 'website' || top === 'website_redesign' || top === 'seo_local';
  const maturity = (websiteish ? c.maturityWebsite : c.maturityAutomation)[
    (i.digitalMaturity ?? 3) - 1
  ]!;
  const level = i.digitalMaturity ?? 3;
  const matText = websiteish
    ? level <= 2
      ? 'Low digital maturity suits a new website'
      : level >= 4
        ? 'Already well set up online'
        : 'Average online presence'
    : level >= 3 && level <= 4
      ? 'Digitally ready for automation'
      : level <= 2
        ? 'Not yet ready for automation'
        : 'Already highly automated';
  add('maturity', matText, maturity - 7.5);

  const chain =
    i.flags.franchiseOfChain ||
    cc.chainNamePatterns.some((p) => new RegExp(p, 'i').test(i.companyName));
  if (chain)
    add('chain', 'Part of a larger chain, decisions are made elsewhere', -c.penalties.chain);
  if (i.flags.competitorAgency)
    add('competitor', 'Looks like a competing agency', -c.penalties.competitorAgency);
  const penalty =
    (chain ? c.penalties.chain : 0) + (i.flags.competitorAgency ? c.penalties.competitorAgency : 0);

  const fit = clamp(Math.round(need + pay + reach + maturity - penalty));
  return { fit, reasons, parts: { need, pay, reach, maturity, penalty } };
}

const ENGAGEMENT_TEXT: Record<string, string> = {
  interested: 'Replied with interest',
  meeting_request: 'Asked for a meeting',
  asked_price: 'Asked about pricing',
  asked_timeline: 'Asked about timeline',
  asked_scope: 'Asked what is included',
  budget_or_decision_maker: 'Mentioned budget or is the decision maker',
  not_now_with_date: 'Said not now, but gave a date to follow up',
  objection: 'Raised an objection',
  not_interested: 'Said they are not interested',
  unsubscribe: 'Asked us to stop contacting them',
  complaint: 'Complained about the email',
};
const ENGAGEMENT_POINTS: Partial<Record<EngagementKind, number>> = {
  interested: 40,
  meeting_request: 55,
  asked_price: 15,
  asked_timeline: 15,
  asked_scope: 15,
  budget_or_decision_maker: 10,
  not_now_with_date: 5,
  objection: -10,
};

export function engagementScore(events: EngagementEvent[]): {
  engagement: number | null;
  reasons: Reason[];
} {
  if (events.length === 0) return { engagement: null, reasons: [] };
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  const seen = new Set<EngagementKind>();
  const reasons: Reason[] = [];
  let total = 0;
  let n = 0;
  for (const e of sorted) {
    if (e.kind === 'unsubscribe' || e.kind === 'complaint') {
      reasons.push({
        code: `engagement_${e.kind}`,
        text: ENGAGEMENT_TEXT[e.kind]!,
        points: -total,
      });
      total = 0;
      break;
    }
    if (e.kind === 'not_interested') {
      reasons.push({
        code: 'engagement_not_interested',
        text: ENGAGEMENT_TEXT.not_interested!,
        points: -total,
      });
      total = 0;
      continue;
    }
    if (e.kind !== 'objection') {
      if (seen.has(e.kind)) continue;
      seen.add(e.kind);
    }
    const delta = ENGAGEMENT_POINTS[e.kind] ?? 0;
    const next = clamp(total + delta);
    n += 1;
    reasons.push({
      code: e.kind === 'objection' ? `engagement_objection_${n}` : `engagement_${e.kind}`,
      text: ENGAGEMENT_TEXT[e.kind]!,
      points: next - total,
      ...(e.messageId ? { params: { messageId: e.messageId } } : {}),
    });
    total = next;
  }
  return { engagement: clamp(total), reasons: reasons.filter((r) => r.points !== 0) };
}

export function gradeFor(conversion: number): Grade {
  if (conversion >= 80) return 'A';
  if (conversion >= 65) return 'B';
  if (conversion >= 50) return 'C';
  if (conversion >= 35) return 'D';
  return 'F';
}

export function engagementEventsFromClassification(
  c: ClassifyReplyOutput,
  at: Date,
  messageId: string,
): EngagementEvent[] {
  const out: EngagementEvent[] = [];
  const push = (kind: EngagementKind) => out.push({ at, kind, messageId });
  if (c.intent === 'interested') push('interested');
  else if (c.intent === 'meeting_request') push('meeting_request');
  else if (c.intent === 'not_interested') push('not_interested');
  else if (c.intent === 'unsubscribe') push('unsubscribe');
  else if (c.intent === 'complaint') push('complaint');
  else if (c.intent === 'not_now' && c.not_now_until) push('not_now_with_date');
  if (c.asks.price) push('asked_price');
  if (c.asks.timeline) push('asked_timeline');
  if (c.asks.scope) push('asked_scope');
  if (c.budget_mentioned || c.decision_maker_present) push('budget_or_decision_maker');
  if (c.objections.length > 0) push('objection');
  return out;
}

const FEATURE_TEXT: Record<keyof ConversionFeatures, [string, string]> = {
  fit: ['Strong match for our services', 'Weak match for our services'],
  engagement: ['Positive reply behaviour', 'Negative reply behaviour'],
  hasReply: ['They have replied', 'No reply yet'],
  needMax: ['A clear, strong need was found', 'No strong need was found'],
  needCount: ['Several needs were found', 'Few needs were found'],
  reach: ['Easy to reach', 'Hard to reach'],
  maturity: ['Digital maturity suits our offer', 'Digital maturity does not suit our offer'],
  cityTier: ['Located in a larger city', 'Located in a smaller city'],
  countryIN: ['Market tends to convert well', 'Market tends to convert less'],
  sequenceExhausted: ['Follow-ups still in progress', 'No reply after the full follow-up sequence'],
};

export function scoreLead(
  i: ScoringInput,
  c: ScoringConfig,
  model?: ConversionModelRuntime | null,
): ScoreResult {
  const f = fitScore(i, c);
  const eng = i.hasReply
    ? engagementScore(i.engagementEvents)
    : { engagement: null, reasons: [] as Reason[] };
  const merged = mergeNeeds(i.needs);
  const features: ConversionFeatures = {
    fit: f.fit,
    engagement: eng.engagement ?? 0,
    hasReply: i.hasReply ? 1 : 0,
    needMax: merged.reduce((m, n) => Math.max(m, n.confidence), 0),
    needCount: merged.length,
    reach: f.parts.reach,
    maturity: f.parts.maturity,
    cityTier: i.cityTier ?? 2,
    countryIN: i.country === 'IN' ? 1 : 0,
    sequenceExhausted: i.sequenceExhausted ? 1 : 0,
  };

  let conversion: number;
  let allReasons: Reason[];
  let modelVersion: string | null = null;
  if (model) {
    const p = model.predict(features);
    conversion = clamp(Math.round(100 * p.probability));
    modelVersion = model.version;
    allReasons = p.contributions
      .filter((x) => x.value !== 0)
      .map((x) => ({
        code: `model_${x.feature}`,
        text: FEATURE_TEXT[x.feature][x.value > 0 ? 0 : 1],
        points: r1(x.value),
      }));
  } else {
    allReasons = [...f.reasons, ...eng.reasons];
    if (i.hasReply) {
      conversion = clamp(Math.round(0.35 * f.fit + 0.65 * (eng.engagement ?? 0)));
    } else {
      conversion = Math.round(0.8 * f.fit);
      if (i.sequenceExhausted) {
        conversion -= c.noReplyPenalty;
        allReasons.push({
          code: 'no_reply',
          text: 'No reply after 2 follow-ups',
          points: -c.noReplyPenalty,
        });
      }
      conversion = clamp(conversion);
    }
  }

  const reasons = [...allReasons]
    .sort((a, b) => Math.abs(b.points) - Math.abs(a.points) || a.code.localeCompare(b.code))
    .slice(0, 3);
  return {
    fit: f.fit,
    engagement: eng.engagement,
    conversion,
    grade: gradeFor(conversion),
    reasons,
    allReasons,
    features,
    scoringVersion: SCORING_VERSION,
    modelVersion,
  };
}

/** Display-only deal band, e.g. "₹25,000 to ₹1,50,000". Null when no band is configured. */
export function dealBandText(
  c: ScoringConfig,
  country: string,
  service: NeedService,
): string | null {
  const cc = c.countries[country] ?? c.countries.default;
  const b = cc.dealBands[service];
  if (!b) return null;
  const cur = cc.currency as CurrencyCode;
  return `${formatMoney(b.low, cur)} to ${formatMoney(b.high, cur)}`;
}
