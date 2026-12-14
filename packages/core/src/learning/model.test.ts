import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRUTH,
  FEATURE_SCALE,
  syntheticFeatures,
  syntheticRows,
  mulberry32,
} from './__fixtures__/synthetic';
import {
  FEATURE_KEYS,
  auc,
  brier,
  compareToRules,
  ece,
  predict,
  splitTrainHoldout,
  toRuntime,
  trainLogistic,
} from './model';

const wonRatio = (rows: { won: number }[]) => rows.filter((r) => r.won === 1).length / rows.length;

describe('syntheticRows', () => {
  it('draws half IN and half US, deterministically', () => {
    const a = syntheticRows(100);
    expect(a.filter((r) => r.features.countryIN === 1)).toHaveLength(50);
    expect(syntheticRows(100)).toEqual(a);
    expect(Object.keys(a[0]!.features).sort()).toEqual([...FEATURE_KEYS].sort());
  });
});

describe('splitTrainHoldout', () => {
  const rows = syntheticRows(400, { rulesMiscalibration: 1 });
  it('splits 320 / 80, stratified by won', () => {
    const { train, holdout } = splitTrainHoldout(rows);
    expect(train).toHaveLength(320);
    expect(holdout).toHaveLength(80);
    expect(Math.abs(wonRatio(train) - wonRatio(holdout))).toBeLessThanOrEqual(0.02);
    expect(new Set([...train, ...holdout].map((r) => r.leadId)).size).toBe(400);
  });
  it('is deterministic for the same seed and differs for another', () => {
    expect(splitTrainHoldout(rows, 42)).toEqual(splitTrainHoldout(rows, 42));
    expect(splitTrainHoldout(rows, 42).holdout).not.toEqual(splitTrainHoldout(rows, 7).holdout);
  });
});

describe('metrics', () => {
  it('brier', () => {
    expect(brier([1, 0], [1, 0])).toBe(0);
    expect(brier([0.5], [1])).toBe(0.25);
  });
  it('ece is 0 for perfectly calibrated bins and positive otherwise', () => {
    const p = [...Array<number>(10).fill(0.1), ...Array<number>(10).fill(0.9)];
    const y = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0];
    expect(ece(p, y)).toBeCloseTo(0, 10);
    expect(ece([0.9, 0.9], [0, 0])).toBeCloseTo(0.9, 10);
  });
  it('auc', () => {
    expect(auc([0.9, 0.8, 0.2, 0.1], [1, 1, 0, 0])).toBe(1);
    expect(auc([0.1, 0.2, 0.8, 0.9], [1, 1, 0, 0])).toBe(0);
    expect(auc([0.5, 0.5, 0.5, 0.5], [1, 0, 1, 0])).toBe(0.5);
    expect(auc([0.5, 0.6], [1, 1])).toBe(0.5);
  });
});

describe('trainLogistic', () => {
  const { train, holdout } = splitTrainHoldout(syntheticRows(2000, { rulesMiscalibration: 1.5 }));
  const model = trainLogistic(train);

  it('recovers the sign of every true coefficient', () => {
    for (const k of FEATURE_KEYS) {
      expect(Math.sign(model.coefficients[k]!), k).toBe(Math.sign(DEFAULT_TRUTH[k]));
    }
    expect(model.features).toEqual([...FEATURE_KEYS]);
  });
  it('reaches holdout auc > 0.75', () => {
    const p = holdout.map((r) => predict(model, r.features));
    expect(
      auc(
        p,
        holdout.map((r) => r.won),
      ),
    ).toBeGreaterThan(0.75);
  });
  it('stores raw-scale coefficients (predict takes raw features)', () => {
    const rand = mulberry32(1);
    const f = syntheticFeatures(rand, 1);
    const p = predict(model, f);
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(1);
    const better = { ...f, fit: f.fit + 20 };
    expect(predict(model, better)).toBeGreaterThan(p);
  });
});

describe('compareToRules ship rule', () => {
  it('ships when the rules are miscalibrated', () => {
    const { train, holdout } = splitTrainHoldout(syntheticRows(2000, { rulesMiscalibration: 1.5 }));
    const c = compareToRules(trainLogistic(train), holdout);
    expect(c.ship).toBe(true);
    expect(c.model.brier).toBeLessThanOrEqual(c.rules.brier - 0.005);
    expect(c.model.ece).toBeLessThanOrEqual(c.rules.ece);
    expect(c.model.n).toBe(holdout.length);
  });
  it('does not ship when the rules are already calibrated', () => {
    const { train, holdout } = splitTrainHoldout(syntheticRows(2000, { rulesMiscalibration: 0 }));
    expect(compareToRules(trainLogistic(train), holdout).ship).toBe(false);
  });
});

describe('toRuntime', () => {
  it('predicts like predict() and sorts contributions by |value|', () => {
    const { train } = splitTrainHoldout(syntheticRows(600));
    const m = trainLogistic(train);
    const rt = toRuntime({ version: 3, ...m });
    expect(rt.version).toBe('3');
    const f = syntheticFeatures(mulberry32(5), 0);
    const r = rt.predict(f);
    expect(r.probability).toBeCloseTo(predict(m, f), 12);
    const abs = r.contributions.map((c) => Math.abs(c.value));
    expect(abs).toEqual([...abs].sort((a, b) => b - a));
    expect(r.contributions).toHaveLength(FEATURE_KEYS.length);
    const sum = r.contributions.reduce((s, c) => s + c.value, m.intercept);
    expect(1 / (1 + Math.exp(-sum))).toBeCloseTo(r.probability, 10);
  });
  it('treats features missing from the row as 0 contribution', () => {
    const rt = toRuntime({
      version: 1,
      features: ['fit'],
      coefficients: { fit: 0.1 },
      intercept: -2,
    });
    const f = syntheticFeatures(mulberry32(5), 1);
    expect(rt.predict(f).contributions).toEqual([{ feature: 'fit', value: 0.1 * f.fit }]);
  });
});

void FEATURE_SCALE;
