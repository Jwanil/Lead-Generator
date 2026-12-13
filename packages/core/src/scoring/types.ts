import { z } from 'zod';
import { NEED_SERVICES, type Grade, type NeedService, type Reason, type SizeBand } from '../domain';
import type { NeedSignal } from '../needs/types';

export type Reachability = 'role_email' | 'personal_email' | 'contact_form' | 'phone_only' | 'none';
export type EngagementKind =
  | 'interested'
  | 'meeting_request'
  | 'asked_price'
  | 'asked_timeline'
  | 'asked_scope'
  | 'budget_or_decision_maker'
  | 'not_now_with_date'
  | 'objection'
  | 'not_interested'
  | 'unsubscribe'
  | 'complaint';
export interface EngagementEvent {
  at: Date;
  kind: EngagementKind;
  messageId?: string;
}
export interface ScoringInput {
  country: string;
  companyName: string;
  category: string | null;
  placeTypes: string[];
  cityTier: number | null;
  needs: NeedSignal[];
  sizeBand: SizeBand | null;
  locationsCount: number | null;
  reachability: Reachability;
  digitalMaturity: 1 | 2 | 3 | 4 | 5 | null;
  flags: { franchiseOfChain: boolean; competitorAgency: boolean };
  hasReply: boolean;
  engagementEvents: EngagementEvent[];
  sequenceExhausted: boolean;
}
export interface CountryScoring {
  currency: string;
  categoryValues: Record<string, number>;
  cityTierMultiplier: Record<string, number>;
  dealBands: Partial<Record<NeedService, { low: number; high: number }>>;
  chainNamePatterns: string[];
}
export interface ScoringConfig {
  version: string;
  weights: { need: number; pay: number; reach: number; maturity: number };
  serviceValue: Record<NeedService, number>;
  sizeScore: Record<SizeBand, number>;
  reachPoints: Record<Reachability, number>;
  maturityWebsite: [number, number, number, number, number];
  maturityAutomation: [number, number, number, number, number];
  penalties: { chain: number; competitorAgency: number };
  noReplyPenalty: number;
  countries: Record<string, CountryScoring> & { default: CountryScoring };
}
export interface ConversionFeatures {
  fit: number;
  engagement: number;
  hasReply: 0 | 1;
  needMax: number;
  needCount: number;
  reach: number;
  maturity: number;
  cityTier: number;
  countryIN: 0 | 1;
  sequenceExhausted: 0 | 1;
}
export interface ConversionModelRuntime {
  version: string;
  predict(f: ConversionFeatures): {
    probability: number;
    contributions: { feature: keyof ConversionFeatures; value: number }[];
  };
}
export interface ScoreResult {
  fit: number;
  engagement: number | null;
  conversion: number;
  grade: Grade;
  reasons: Reason[];
  allReasons: Reason[];
  features: ConversionFeatures;
  scoringVersion: string;
  modelVersion: string | null;
}

// --- scoringConfigSchema (implemented in Task 2; Settings and Task 9 validate with it) ------

const num = z.number().finite();
const nonNeg = num.min(0);
const unit = num.min(0).max(1);
const SIZE_BANDS = ['solo', 'small', 'medium', 'large'] as const;
const REACHABILITY = [
  'role_email',
  'personal_email',
  'contact_form',
  'phone_only',
  'none',
] as const;
const five = z.tuple([nonNeg, nonNeg, nonNeg, nonNeg, nonNeg]);

const validPattern = z.string().refine(
  (p) => {
    try {
      new RegExp(p, 'i');
      return true;
    } catch {
      return false;
    }
  },
  { message: 'Not a valid regular expression' },
);

const countryScoringSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  categoryValues: z.record(z.string(), unit),
  cityTierMultiplier: z.record(z.string(), nonNeg),
  dealBands: z.partialRecord(
    z.enum(NEED_SERVICES),
    z.strictObject({ low: nonNeg, high: nonNeg }).refine((b) => b.low <= b.high, {
      message: 'low must not exceed high',
    }),
  ),
  chainNamePatterns: z.array(validPattern),
});

export const scoringConfigSchema: z.ZodType<ScoringConfig> = z.strictObject({
  version: z.string().min(1),
  weights: z.strictObject({ need: nonNeg, pay: nonNeg, reach: nonNeg, maturity: nonNeg }),
  serviceValue: z.record(z.enum(NEED_SERVICES), unit),
  sizeScore: z.record(z.enum(SIZE_BANDS), unit),
  reachPoints: z.record(z.enum(REACHABILITY), nonNeg),
  maturityWebsite: five,
  maturityAutomation: five,
  penalties: z.strictObject({ chain: nonNeg, competitorAgency: nonNeg }),
  noReplyPenalty: nonNeg,
  countries: z.object({ default: countryScoringSchema }).catchall(countryScoringSchema),
});
