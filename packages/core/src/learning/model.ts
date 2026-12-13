/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 36 implements these */
// Task 2 stub. Task 36 replaces the bodies, not the signatures.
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

/** stratified by won; seed 42, holdout 0.2 by default */
export function splitTrainHoldout(
  rows: TrainingRow[],
  seed?: number,
  holdout?: number,
): { train: TrainingRow[]; holdout: TrainingRow[] } {
  throw new Error('not implemented: splitTrainHoldout');
}

/** defaults: l2 1, learningRate 0.1, epochs 3000 */
export function trainLogistic(
  rows: TrainingRow[],
  o?: { l2?: number; learningRate?: number; epochs?: number },
): TrainedModel {
  throw new Error('not implemented: trainLogistic');
}

export function predict(m: TrainedModel, f: ConversionFeatures): number {
  throw new Error('not implemented: predict');
}

export function brier(p: number[], y: number[]): number {
  throw new Error('not implemented: brier');
}

/** bins default 10 */
export function ece(p: number[], y: number[], bins?: number): number {
  throw new Error('not implemented: ece');
}

export function auc(p: number[], y: number[]): number {
  throw new Error('not implemented: auc');
}

export function compareToRules(
  m: TrainedModel,
  holdout: TrainingRow[],
): { model: Metrics; rules: Metrics; ship: boolean } {
  throw new Error('not implemented: compareToRules');
}

export function toRuntime(row: {
  version: number;
  features: string[];
  coefficients: Record<string, number>;
  intercept: number;
}): ConversionModelRuntime {
  throw new Error('not implemented: toRuntime');
}
