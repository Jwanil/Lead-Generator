// Learning loop (Task 36): logistic regression on closed leads, compared with the rule scores.
// Pure: no I/O, no clock. Used only once MIN_CLOSED_LEADS closed leads exist.
import type { ConversionFeatures, ConversionModelRuntime } from '../scoring/types';

export const MIN_CLOSED_LEADS = 200;
export const FEATURE_KEYS: readonly (keyof ConversionFeatures)[] = [
  'fit',
  'engagement',
  'hasReply',
  'needMax',
  'needCount',
  'reach',
  'maturity',
  'cityTier',
  'countryIN',
  'sequenceExhausted',
];

/**
 * The rules conversion score (0-100) for saved features, as scoreLead computes it without a
 * model (packages/core/src/scoring/index.ts). Lets rules and model see the same features.
 */
export function rulesConversion(f: ConversionFeatures, noReplyPenalty: number): number {
  const clamp = (n: number) => Math.max(0, Math.min(100, n));
  if (f.hasReply) return clamp(Math.round(0.35 * f.fit + 0.65 * f.engagement));
  let c = Math.round(0.8 * f.fit);
  if (f.sequenceExhausted) c -= noReplyPenalty;
  return clamp(c);
}

/** rulesProbability = rules conversion / 100 */
export interface TrainingRow {
  leadId: string;
  features: ConversionFeatures;
  won: 0 | 1;
  rulesProbability: number;
}
/** raw-scale coefficients */
export interface TrainedModel {
  features: string[];
  coefficients: Record<string, number>;
  intercept: number;
}
export interface Metrics {
  brier: number;
  ece: number;
  auc: number;
  n: number;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], rand: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** stratified by won; seed 42, holdout 0.2 by default */
export function splitTrainHoldout(
  rows: TrainingRow[],
  seed = 42,
  holdout = 0.2,
): { train: TrainingRow[]; holdout: TrainingRow[] } {
  const rand = mulberry32(seed);
  const won = shuffled(
    rows.filter((r) => r.won === 1),
    rand,
  );
  const lost = shuffled(
    rows.filter((r) => r.won === 0),
    rand,
  );
  const total = Math.round(rows.length * holdout);
  const wonN = rows.length
    ? Math.min(won.length, Math.round((total * won.length) / rows.length))
    : 0;
  const lostN = Math.min(lost.length, total - wonN);
  return {
    holdout: [...won.slice(0, wonN), ...lost.slice(0, lostN)],
    train: [...won.slice(wonN), ...lost.slice(lostN)],
  };
}

/**
 * Batch gradient descent on the mean log loss plus an L2 penalty (l2 / 2n) * |w|^2 over
 * standardised features, then the scaling is folded back so the stored coefficients apply
 * to raw feature values. defaults: l2 1, learningRate 0.1, epochs 3000
 */
export function trainLogistic(
  rows: TrainingRow[],
  o: { l2?: number; learningRate?: number; epochs?: number } = {},
): TrainedModel {
  const l2 = o.l2 ?? 1;
  const lr = o.learningRate ?? 0.1;
  const epochs = o.epochs ?? 3000;
  const keys = [...FEATURE_KEYS];
  const n = rows.length;
  const d = keys.length;
  if (n === 0) {
    return {
      features: keys,
      coefficients: Object.fromEntries(keys.map((k) => [k, 0])),
      intercept: 0,
    };
  }
  const mean = keys.map((k) => rows.reduce((s, r) => s + r.features[k], 0) / n);
  const sd = keys.map((k, j) => {
    const v = rows.reduce((s, r) => s + (r.features[k] - mean[j]!) ** 2, 0) / n;
    return Math.sqrt(v) || 1;
  });
  const X = rows.map((r) => keys.map((k, j) => (r.features[k] - mean[j]!) / sd[j]!));
  const y = rows.map((r) => r.won);
  const w = new Array<number>(d).fill(0);
  let b = 0;
  const grad = new Array<number>(d).fill(0);
  for (let e = 0; e < epochs; e++) {
    grad.fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      const xi = X[i]!;
      let z = b;
      for (let j = 0; j < d; j++) z += w[j]! * xi[j]!;
      const err = sigmoid(z) - y[i]!;
      gb += err;
      for (let j = 0; j < d; j++) grad[j]! += err * xi[j]!;
    }
    b -= (lr * gb) / n;
    for (let j = 0; j < d; j++) w[j] = w[j]! - lr * (grad[j]! / n + (l2 / n) * w[j]!);
  }
  const coefficients: Record<string, number> = {};
  let intercept = b;
  keys.forEach((k, j) => {
    coefficients[k] = w[j]! / sd[j]!;
    intercept -= (w[j]! * mean[j]!) / sd[j]!;
  });
  return { features: keys, coefficients, intercept };
}

function logit(
  m: { features: string[]; coefficients: Record<string, number>; intercept: number },
  f: ConversionFeatures,
) {
  let z = m.intercept;
  for (const k of m.features)
    z += (m.coefficients[k] ?? 0) * (f[k as keyof ConversionFeatures] ?? 0);
  return z;
}

export function predict(m: TrainedModel, f: ConversionFeatures): number {
  return sigmoid(logit(m, f));
}

export function brier(p: number[], y: number[]): number {
  if (p.length === 0) return 0;
  return p.reduce((s, pi, i) => s + (pi - y[i]!) ** 2, 0) / p.length;
}

/** Expected calibration error over equal-width bins; bins default 10 */
export function ece(p: number[], y: number[], bins = 10): number {
  const n = p.length;
  if (n === 0) return 0;
  const sumP = new Array<number>(bins).fill(0);
  const sumY = new Array<number>(bins).fill(0);
  const count = new Array<number>(bins).fill(0);
  p.forEach((pi, i) => {
    const bin = Math.min(bins - 1, Math.floor(pi * bins));
    sumP[bin]! += pi;
    sumY[bin]! += y[i]!;
    count[bin]! += 1;
  });
  let total = 0;
  for (let k = 0; k < bins; k++) {
    if (count[k]) total += (count[k]! / n) * Math.abs(sumP[k]! / count[k]! - sumY[k]! / count[k]!);
  }
  return total;
}

/** Rank-based AUC with tied scores sharing their average rank; 0.5 when a class is empty. */
export function auc(p: number[], y: number[]): number {
  const order = p.map((_, i) => i).sort((a, b) => p[a]! - p[b]!);
  const ranks = new Array<number>(p.length).fill(0);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && p[order[j + 1]!] === p[order[i]!]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[order[k]!] = avg;
    i = j + 1;
  }
  const pos = y.filter((v) => v === 1).length;
  const neg = y.length - pos;
  if (pos === 0 || neg === 0) return 0.5;
  const sumPos = y.reduce((s, v, i) => (v === 1 ? s + ranks[i]! : s), 0);
  return (sumPos - (pos * (pos + 1)) / 2) / (pos * neg);
}

function metricsOf(p: number[], y: number[]): Metrics {
  return { brier: brier(p, y), ece: ece(p, y), auc: auc(p, y), n: p.length };
}

/** Ship only if the model beats the rules by 0.005 Brier and is no worse on ECE. */
export function compareToRules(
  m: TrainedModel,
  holdout: TrainingRow[],
): { model: Metrics; rules: Metrics; ship: boolean } {
  const y = holdout.map((r) => r.won);
  const model = metricsOf(
    holdout.map((r) => predict(m, r.features)),
    y,
  );
  const rules = metricsOf(
    holdout.map((r) => r.rulesProbability),
    y,
  );
  return { model, rules, ship: model.brier <= rules.brier - 0.005 && model.ece <= rules.ece };
}

export function toRuntime(row: {
  version: number;
  features: string[];
  coefficients: Record<string, number>;
  intercept: number;
}): ConversionModelRuntime {
  return {
    version: String(row.version),
    predict(f) {
      const contributions = row.features
        .map((k) => ({
          feature: k as keyof ConversionFeatures,
          value: (row.coefficients[k] ?? 0) * (f[k as keyof ConversionFeatures] ?? 0),
        }))
        .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
      return { probability: sigmoid(logit(row, f)), contributions };
    },
  };
}
