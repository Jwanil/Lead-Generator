import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { TRPCError } from '@trpc/server';
import { insertExportLog } from '@leadgen/db/repo/export-rows';
import { createTestDb, insertUser, resetData } from '@leadgen/db/testing';
import { createTestCaller, WEB_TEST_DB } from '../test-utils';

const { db, pool } = createTestDb(WEB_TEST_DB);
afterAll(() => pool.end());
beforeEach(() => resetData(db));

const log = (userId: string, n: number) =>
  insertExportLog(db, {
    userId,
    format: 'csv',
    page: 'leads',
    filters: {},
    columns: ['grade'],
    rowCount: n,
    fileName: `f${n}.csv`,
    filePath: `/tmp/f${n}.csv`,
    encrypted: false,
    crmPreset: null,
  });

describe('exports router', () => {
  it('recent returns only the caller last 20, newest first', async () => {
    const other = await insertUser(db, 'sales');
    const t = await createTestCaller({ db, role: 'sales' });
    await log(other.id, 99);
    for (let i = 1; i <= 22; i++) await log(t.userId!, i);
    const rows = await t.caller.exports.recent();
    expect(rows).toHaveLength(20);
    expect(rows.every((r) => r.rowCount !== 99)).toBe(true);
    expect(rows[0]!.rowCount).toBe(22);
    expect(rows[0]!.downloadable).toBe(true);
  });

  it('is closed to viewers and anonymous callers', async () => {
    const code = async (role: 'viewer' | null) => {
      const t = await createTestCaller({ db, role });
      try {
        await t.caller.exports.recent();
        return 'OK';
      } catch (e) {
        return e instanceof TRPCError ? e.code : 'OTHER';
      }
    };
    expect(await code('viewer')).toBe('FORBIDDEN');
    expect(await code(null)).toBe('UNAUTHORIZED');
  });

  it('options offers Google Sheets only when a Sheets client exists', async () => {
    const off = await createTestCaller({ db, role: 'admin' });
    expect((await off.caller.exports.options()).gsheets).toBe(false);
    const on = await createTestCaller({
      db,
      role: 'admin',
      integrations: { sheets: { replaceValues: async () => undefined } },
    });
    expect((await on.caller.exports.options()).gsheets).toBe(true);
  });
});
