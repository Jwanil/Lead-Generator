import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DEFAULT_API_BUDGETS } from '@leadgen/core/usage';
import { createTestDb } from '../test-helpers';
import { insertUser, resetData } from '../testing';
import { getApiBudgets, getKillSwitch, getSetting, setKillSwitch, setSetting } from './settings';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

describe('settings', () => {
  it('kill switch is off after reset and persists {engaged: true}', async () => {
    expect(await getKillSwitch(db)).toBe(false);
    const u = await insertUser(db);
    await setKillSwitch(db, true, u.id);
    expect(await getKillSwitch(db)).toBe(true);
    expect(
      await getSetting(db, 'kill_switch', z.object({ engaged: z.boolean() }), { engaged: false }),
    ).toEqual({ engaged: true });
    await setKillSwitch(db, false, u.id);
    expect(await getKillSwitch(db)).toBe(false);
  });

  it('getSetting falls back when missing or invalid; setSetting upserts', async () => {
    const schema = z.number();
    expect(await getSetting(db, 'x', schema, 7)).toBe(7);
    await setSetting(db, 'x', 3, null);
    await setSetting(db, 'x', 4, null);
    expect(await getSetting(db, 'x', schema, 7)).toBe(4);
    await setSetting(db, 'x', 'not a number', null);
    expect(await getSetting(db, 'x', schema, 7)).toBe(7);
  });

  it('getApiBudgets returns the seeded defaults, then stored values', async () => {
    expect(await getApiBudgets(db)).toEqual(DEFAULT_API_BUDGETS);
    const custom = { brave: { dailyUnits: 1, monthlyUnits: null, monthlyUsd: null } };
    await setSetting(db, 'api_budgets', custom, null);
    expect(await getApiBudgets(db)).toEqual(custom);
  });
});
