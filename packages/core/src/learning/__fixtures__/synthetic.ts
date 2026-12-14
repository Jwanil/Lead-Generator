// Synthetic closed-lead data for the learning-loop tests. Fake businesses only: no real data.
import type { ConversionFeatures } from '../../scoring/types';
import type { TrainingRow } from '../model';

/** Seeded PRNG so every run draws the same rows. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Key = keyof ConversionFeatures;

/** Population mean and sd per feature; "standardised" below means (x - mean) / sd. */
export const FEATURE_SCALE: Record<Key, { mean: number; sd: number }> = {
  fit: { mean: 50, sd: 20 },
  engagement: { mean: 40, sd: 25 },
  hasReply: { mean: 0.3, sd: 0.46 },
  needMax: { mean: 0.5, sd: 0.29 },
  needCount: { mean: 2, sd: 1.4 },
  reach: { mean: 0.5, sd: 0.29 },
  maturity: { mean: 50, sd: 25 },
  cityTier: { mean: 2, sd: 0.8 },
  countryIN: { mean: 0.5, sd: 0.5 },
  sequenceExhausted: { mean: 0.2, sd: 0.4 },
};

/** True coefficients on standardised features (the "truth" the model should recover). */
export const DEFAULT_TRUTH: Record<Key, number> = {
  fit: 0.8,
  engagement: 0.6,
  hasReply: 0.7,
  needMax: 0.5,
  needCount: 0.3,
  reach: 0.4,
  maturity: -0.4,
  cityTier: -0.3,
  countryIN: 0.3,
  sequenceExhausted: -0.6,
};
export const TRUTH_INTERCEPT = -0.8;

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function gauss(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

export function syntheticFeatures(rand: () => number, countryIN: 0 | 1): ConversionFeatures {
  return {
    fit: Math.round(clamp(50 + 20 * gauss(rand), 0, 100)),
    engagement: Math.round(clamp(40 + 25 * gauss(rand), 0, 100)),
    hasReply: rand() < 0.3 ? 1 : 0,
    needMax: rand(),
    needCount: Math.floor(rand() * 5),
    reach: rand(),
    maturity: Math.round(clamp(50 + 25 * gauss(rand), 0, 100)),
    cityTier: 1 + Math.floor(rand() * 3),
    countryIN,
    sequenceExhausted: rand() < 0.2 ? 1 : 0,
  };
}

export function trueProbability(f: ConversionFeatures, truth: Record<Key, number>): number {
  let z = TRUTH_INTERCEPT;
  for (const k of Object.keys(truth) as Key[]) {
    z += truth[k] * ((f[k] - FEATURE_SCALE[k].mean) / FEATURE_SCALE[k].sd);
  }
  return sigmoid(z);
}

/**
 * `n` closed leads, half IN and half US. won ~ Bernoulli(sigmoid(truth . standardised
 * features)). rulesProbability is the true probability shifted by `rulesMiscalibration`
 * logits (0 = perfectly calibrated rules; 1.5 = rules that are too optimistic).
 */
export function syntheticRows(
  n: number,
  o: { truth?: Record<Key, number>; rulesMiscalibration?: number; seed?: number } = {},
): TrainingRow[] {
  const truth = o.truth ?? DEFAULT_TRUTH;
  const shift = o.rulesMiscalibration ?? 0;
  const rand = mulberry32(o.seed ?? 42);
  const rows: TrainingRow[] = [];
  for (let i = 0; i < n; i++) {
    const features = syntheticFeatures(rand, i % 2 === 0 ? 1 : 0);
    const p = trueProbability(features, truth);
    const won = rand() < p ? 1 : 0;
    const logit = Math.log(p / (1 - p));
    rows.push({
      leadId: `FAKE_LEAD_${String(i).padStart(5, '0')}`,
      features,
      won,
      rulesProbability: sigmoid(logit + shift),
    });
  }
  return rows;
}
