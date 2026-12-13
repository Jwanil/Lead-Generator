import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { DEFAULT_SCORING_CONFIG } from '@leadgen/core/scoring';
import { createTestDb } from '../test-helpers';
import { insertUser, resetData } from '../testing';
import {
  activateScoringConfig,
  getActiveScoringConfig,
  listScoringConfigs,
  saveScoringConfig,
} from './scoring-config';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

describe('scoring-config repo', () => {
  it('returns version 0 and the default when there are no rows', async () => {
    expect(await getActiveScoringConfig(db)).toEqual({
      version: 0,
      config: DEFAULT_SCORING_CONFIG,
    });
    expect(await listScoringConfigs(db)).toEqual([]);
  });

  it('rejects an invalid config with a ZodError and writes nothing', async () => {
    const u = await insertUser(db);
    await expect(saveScoringConfig(db, { nope: true }, 'bad', u.id)).rejects.toBeInstanceOf(
      ZodError,
    );
    expect(await listScoringConfigs(db)).toEqual([]);
  });

  it('two saves give versions 1 and 2 with only 2 active; activate switches back', async () => {
    const u = await insertUser(db);
    expect(await saveScoringConfig(db, DEFAULT_SCORING_CONFIG, 'first', u.id)).toBe(1);
    expect(await saveScoringConfig(db, DEFAULT_SCORING_CONFIG, 'second', u.id)).toBe(2);
    const list = await listScoringConfigs(db);
    expect(list.map((r) => [r.version, r.isActive, r.note])).toEqual([
      [2, true, 'second'],
      [1, false, 'first'],
    ]);
    expect((await getActiveScoringConfig(db)).version).toBe(2);
    await activateScoringConfig(db, 1);
    expect((await getActiveScoringConfig(db)).version).toBe(1);
    expect((await listScoringConfigs(db)).filter((r) => r.isActive)).toHaveLength(1);
    await expect(activateScoringConfig(db, 99)).rejects.toThrow(/99/);
  });
});
