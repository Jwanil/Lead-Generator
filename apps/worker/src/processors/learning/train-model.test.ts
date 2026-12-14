import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { DEFAULT_SCORING_CONFIG } from '@leadgen/core/scoring';
import { rulesConversion } from '@leadgen/core/learning';
import { conversionModel, weeklyReport } from '@leadgen/db';
import { insertCompanyLead, resetData, type Preset } from '@leadgen/db/testing';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../../testing';
import { runCli } from '../../cli/train-model';
import { createTrainModelHandler } from './train-model';

let deps: TestWorkerDeps;
beforeEach(async () => {
  if (deps) await deps.close();
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
});
afterAll(async () => {
  await deps?.close();
});

const run = () => runJob(createTrainModelHandler(deps), 'train-model', {});

// --- synthetic closed leads (fake businesses; seeded PRNG) ----------------------------------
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
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/**
 * Half IN, half US. The rules baseline is recomputed from the saved features, so the outcome
 * decides calibration: rulesCalibrated = outcomes drawn from the rules probability itself;
 * otherwise from a logistic truth the rule formula does not match.
 */
async function seedClosed(n: number, rulesCalibrated: boolean) {
  const rand = mulberry32(42);
  for (let i = 0; i < n; i++) {
    const preset: Preset = i % 2 === 0 ? 'IN' : 'US';
    const features = {
      fit: Math.round(rand() * 100),
      engagement: Math.round(rand() * 100),
      hasReply: (rand() < 0.3 ? 1 : 0) as 0 | 1,
      needMax: rand(),
      needCount: Math.floor(rand() * 5),
      reach: rand(),
      maturity: Math.round(rand() * 100),
      cityTier: 1 + Math.floor(rand() * 3),
      countryIN: (preset === 'IN' ? 1 : 0) as 0 | 1,
      sequenceExhausted: (rand() < 0.2 ? 1 : 0) as 0 | 1,
    };
    const p = rulesCalibrated
      ? rulesConversion(features, DEFAULT_SCORING_CONFIG.noReplyPenalty) / 100
      : sigmoid(
          -1 +
            0.05 * (features.fit - 50) +
            0.03 * (features.engagement - 50) +
            1.2 * features.hasReply +
            2 * (features.needMax - 0.5),
        );
    const won = rand() < p;
    await insertCompanyLead(deps.db, preset, {
      lead: {
        stage: won ? 'won' : 'lost',
        lostReason: won ? null : 'no_budget',
        scoreExplanation: { features },
      },
    });
  }
}

async function openLead(preset: Preset, stage: 'new' | 'contacted' | 'won') {
  return (await insertCompanyLead(deps.db, preset, { lead: { stage } })).lead;
}

describe('train-model job', () => {
  it('with 150 closed leads writes only the weekly_report', async () => {
    await seedClosed(150, false);
    await run();
    expect(await deps.db.select().from(conversionModel)).toHaveLength(0);
    const reports = await deps.db.select().from(weeklyReport);
    expect(reports).toHaveLength(1);
    expect(reports[0]!.kind).toBe('train_model');
    expect(reports[0]!.payload).toEqual({ closed: 150, needed: 200 });
    // ISO week: the Monday of 2026-12-14 (a Monday) is the same day.
    expect(reports[0]!.periodStart).toBe('2026-12-14');
    expect(deps.enqueued).toHaveLength(0);
    await run();
    expect(await deps.db.select().from(weeklyReport)).toHaveLength(1);
  });

  it('activates a model that beats miscalibrated rules and rescoring open leads', async () => {
    await seedClosed(400, false);
    const prev = await deps.db
      .insert(conversionModel)
      .values({
        version: 1,
        status: 'active',
        features: ['fit'],
        coefficients: { fit: 0 },
        intercept: 0,
      })
      .returning();
    const open1 = await openLead('IN', 'new');
    const open2 = await openLead('US', 'contacted');
    await openLead('US', 'won');
    await run();

    const models = await deps.db.select().from(conversionModel).orderBy(conversionModel.version);
    expect(models.map((m) => [m.version, m.status])).toEqual([
      [1, 'candidate'],
      [2, 'active'],
    ]);
    expect(prev).toHaveLength(1);
    const m = models[1]!;
    expect(m.nTrain).toBe(320);
    expect(m.nHoldout).toBe(80);
    expect(m.features).toHaveLength(10);
    const metrics = m.metrics as { model: { brier: number }; rules: { brier: number } };
    expect(metrics.model.brier).toBeLessThan(metrics.rules.brier);

    const scoreJobs = deps.enqueued.filter((j) => j.queue === 'score');
    expect(scoreJobs.map((j) => (j.data as { leadId: string }).leadId).sort()).toEqual(
      [open1.id, open2.id].sort(),
    );
    expect(
      scoreJobs.every((j) => (j.data as { trigger: string }).trigger === 'config_changed'),
    ).toBe(true);
    const report = (
      await deps.db.select().from(weeklyReport).where(eq(weeklyReport.kind, 'train_model'))
    )[0]!;
    expect(report.payload).toMatchObject({
      closed: 400,
      needed: 200,
      status: 'active',
      version: 2,
    });
  });

  it('is idempotent per ISO week: a second run saves no new version or rescore', async () => {
    await seedClosed(400, false);
    await openLead('IN', 'new');
    await run();
    const enqueued = deps.enqueued.length;
    await run();
    expect(await deps.db.select().from(conversionModel)).toHaveLength(1);
    expect(await deps.db.select().from(weeklyReport)).toHaveLength(1);
    expect(deps.enqueued).toHaveLength(enqueued);
  });

  it('rejects a model when the rules are already calibrated: no rescore, active untouched', async () => {
    await seedClosed(400, true);
    await openLead('IN', 'new');
    await run();
    const models = await deps.db.select().from(conversionModel);
    expect(models.map((m) => m.status)).toEqual(['rejected']);
    expect(deps.enqueued.filter((j) => j.queue === 'score')).toHaveLength(0);
  });
});

describe('pnpm learning:train --dry-run', () => {
  it('prints model vs rules metrics and writes nothing', async () => {
    await seedClosed(400, false);
    const lines: string[] = [];
    const code = await runCli(['--dry-run'], { deps, write: (s) => lines.push(s) });
    expect(code).toBe(0);
    const out = lines.join('\n');
    for (const word of ['Brier', 'ECE', 'AUC', 'model', 'rules', 'ship'])
      expect(out).toContain(word);
    expect(out).toMatch(/80/);
    expect(await deps.db.select().from(conversionModel)).toHaveLength(0);
    expect(await deps.db.select().from(weeklyReport)).toHaveLength(0);
    expect(deps.enqueued).toHaveLength(0);
  });

  it('reports too few closed leads without writing', async () => {
    await seedClosed(30, false);
    const lines: string[] = [];
    expect(await runCli(['--dry-run'], { deps, write: (s) => lines.push(s) })).toBe(0);
    expect(lines.join('\n')).toContain('30');
    expect(await deps.db.select().from(weeklyReport)).toHaveLength(0);
  });
});
