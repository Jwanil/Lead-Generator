/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 5 implements these */
// Task 2 stub. Task 5 replaces the function bodies, not the signatures. The constants are the
// values from Task 5's brief, so Settings and Task 9 can validate and store them already.
import type { Grade, NeedService } from '../domain';
import type { ClassifyReplyOutput } from '../llm-contracts';
import type {
  ConversionModelRuntime,
  CountryScoring,
  EngagementEvent,
  ScoreResult,
  ScoringConfig,
  ScoringInput,
} from './types';
import type { Reason } from '../domain';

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

export function scoreLead(
  i: ScoringInput,
  c: ScoringConfig,
  model?: ConversionModelRuntime | null,
): ScoreResult {
  throw new Error('not implemented: scoreLead');
}

export function fitScore(
  i: ScoringInput,
  c: ScoringConfig,
): {
  fit: number;
  reasons: Reason[];
  parts: { need: number; pay: number; reach: number; maturity: number; penalty: number };
} {
  throw new Error('not implemented: fitScore');
}

export function engagementScore(events: EngagementEvent[]): {
  engagement: number | null;
  reasons: Reason[];
} {
  throw new Error('not implemented: engagementScore');
}

export function gradeFor(conversion: number): Grade {
  throw new Error('not implemented: gradeFor');
}

export function engagementEventsFromClassification(
  c: ClassifyReplyOutput,
  at: Date,
  messageId: string,
): EngagementEvent[] {
  throw new Error('not implemented: engagementEventsFromClassification');
}

/** uses formatMoney */
export function dealBandText(
  c: ScoringConfig,
  country: string,
  service: NeedService,
): string | null {
  throw new Error('not implemented: dealBandText');
}
