import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { holiday } from '../schema';
import { createTestDb, resetData } from '../testing';
import { holidaySet } from './holidays';

const { db, pool } = createTestDb();

beforeEach(async () => {
  await resetData(db);
});
afterAll(async () => {
  await pool.end();
});

describe('holidaySet', () => {
  it('US: national (observed) holidays in the range, both ends inclusive', async () => {
    const s = await holidaySet(db, 'US', '2026-12-25', '2027-01-18');
    expect([...s].sort()).toEqual(['2026-12-25', '2027-01-01', '2027-01-18']);
  });

  it('US: excludes holidays outside the range', async () => {
    const s = await holidaySet(db, 'US', '2026-12-01', '2026-12-24');
    expect(s.size).toBe(0);
  });

  it('IN: merges national days with admin-entered festival rows for that country only', async () => {
    await db.insert(holiday).values([
      { country: 'IN', date: '2026-11-08', name: 'Festival (admin entry)' },
      { country: 'IN', date: '2027-03-04', name: 'Festival outside range' },
      { country: 'US', date: '2026-11-09', name: 'US-only admin entry' },
    ]);
    const s = await holidaySet(db, 'IN', '2026-08-01', '2026-12-31');
    expect([...s].sort()).toEqual(['2026-08-15', '2026-10-02', '2026-11-08']);
  });

  it('US: merges admin rows too, and a range spanning years gets both years', async () => {
    await db.insert(holiday).values({ country: 'US', date: '2026-12-24', name: 'Christmas Eve' });
    const s = await holidaySet(db, 'us', '2026-12-20', '2027-01-05');
    expect([...s].sort()).toEqual(['2026-12-24', '2026-12-25', '2027-01-01']);
  });

  it('a country with no national rules returns only its table rows', async () => {
    await db.insert(holiday).values({ country: 'GB', date: '2026-12-28', name: 'Bank holiday' });
    expect([...(await holidaySet(db, 'GB', '2026-12-01', '2026-12-31'))]).toEqual(['2026-12-28']);
  });
});
