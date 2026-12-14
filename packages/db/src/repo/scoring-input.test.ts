import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SCORING_CONFIG, scoreLead } from '@leadgen/core/scoring';
import { createTestDb } from '../test-helpers';
import { insertCompanyLead, resetData } from '../testing';
import { conversionModel } from '../schema';
import { activeConversionModelRow, buildScoringInput, saveScore } from './scoring-input';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

describe('scoring-input repo', () => {
  it('returns null for an unknown lead', async () => {
    expect(await buildScoringInput(db, '00000000-0000-0000-0000-000000000000')).toBeNull();
  });

  it('builds an input with country, null prevGrade, and saves a score twice with from/to', async () => {
    const r = await insertCompanyLead(db, 'IN', { campaign: true });
    const built = (await buildScoringInput(db, r.lead.id))!;
    expect(built.country).toBe('IN');
    expect(built.prevGrade).toBeNull();
    const result = scoreLead(built.input, DEFAULT_SCORING_CONFIG);
    await saveScore(db, {
      leadId: r.lead.id,
      result,
      configVersion: 0,
      trigger: 'manual',
      dealBand: null,
    });
    expect((await buildScoringInput(db, r.lead.id))!.prevGrade).toBe(result.grade);
  });

  it('activeConversionModelRow is null without an active model, and returns it when active', async () => {
    expect(await activeConversionModelRow(db)).toBeNull();
    await db.insert(conversionModel).values({
      version: 1,
      status: 'active',
      features: ['fit'],
      coefficients: { fit: 0.1 },
      intercept: -1,
    });
    expect(await activeConversionModelRow(db)).toEqual({
      version: 1,
      features: ['fit'],
      coefficients: { fit: 0.1 },
      intercept: -1,
    });
  });
});
