import { randomUUID } from 'node:crypto';
import { or, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { suppression } from '../schema';
import { createTestDb, resetData } from '../testing';
import { addSuppression, suppressionStatus } from './suppression';

const { db, pool } = createTestDb();

beforeEach(async () => {
  await resetData(db);
});
afterAll(async () => {
  await pool.end();
});

// Suppression rows survive resetData (append-only), so every test uses fresh addresses.
const uniq = () => randomUUID().slice(0, 8);

const rowsFor = (email: string | null, domain: string | null) =>
  db
    .select()
    .from(suppression)
    .where(
      or(
        email ? eq(suppression.email, email) : undefined,
        domain ? eq(suppression.domain, domain) : undefined,
      ),
    );

describe.each(['IN', 'US'] as const)('suppression (%s)', (market) => {
  const tld = market === 'IN' ? 'in.example' : 'us.example';

  it('suppressionStatus matches the email case-insensitively', async () => {
    const u = uniq();
    await addSuppression(db, { email: `Info.${u}@Clinic-${u}.${tld}`, reason: 'unsubscribed' });
    expect(await suppressionStatus(db, `info.${u}@clinic-${u}.${tld}`)).toEqual({
      email: true,
      domain: false,
    });
    expect(await suppressionStatus(db, `  INFO.${u}@CLINIC-${u}.${tld.toUpperCase()} `)).toEqual({
      email: true,
      domain: false,
    });
    expect(await suppressionStatus(db, `sales.${u}@clinic-${u}.${tld}`)).toEqual({
      email: false,
      domain: false,
    });
  });

  it('suppressionStatus matches the domain of the email, case-insensitively', async () => {
    const u = uniq();
    await addSuppression(db, { domain: `Blocked-${u}.${tld}`, reason: 'manual' });
    expect(await suppressionStatus(db, `owner@BLOCKED-${u}.${tld}`)).toEqual({
      email: false,
      domain: true,
    });
    expect(await suppressionStatus(db, `owner@other-${u}.${tld}`)).toEqual({
      email: false,
      domain: false,
    });
  });

  it('a suppressed domain also covers its subdomains, but not look-alike domains', async () => {
    const u = uniq();
    await addSuppression(db, { domain: `parent-${u}.${tld}`, reason: 'legal_request' });
    expect((await suppressionStatus(db, `a@mail.parent-${u}.${tld}`)).domain).toBe(true);
    expect((await suppressionStatus(db, `a@notparent-${u}.${tld}`)).domain).toBe(false);
  });

  it('addSuppression lower-cases and trims, and skips an identical existing row', async () => {
    const u = uniq();
    const email = `Bounce.${u}@Shop-${u}.${tld}`;
    await addSuppression(db, { email, reason: 'bounced' });
    await addSuppression(db, { email: ` ${email.toUpperCase()} `, reason: 'bounced' });
    const rows = await rowsFor(email.toLowerCase(), null);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: email.toLowerCase(), domain: null, reason: 'bounced' });
  });

  it('a different reason for the same address is kept as history (rows are only inserted)', async () => {
    const u = uniq();
    const email = `x.${u}@shop-${u}.${tld}`;
    await addSuppression(db, { email, reason: 'bounced' });
    await addSuppression(db, { email, reason: 'unsubscribed' });
    expect((await rowsFor(email, null)).map((r) => r.reason).sort()).toEqual([
      'bounced',
      'unsubscribed',
    ]);
  });

  it('domain rows are normalised (leading @ removed)', async () => {
    const u = uniq();
    await addSuppression(db, { domain: `@Dom-${u}.${tld}`, reason: 'complaint' });
    expect(await rowsFor(null, `dom-${u}.${tld}`)).toHaveLength(1);
  });

  it('rejects a row with neither email nor domain', async () => {
    await expect(addSuppression(db, { reason: 'manual' })).rejects.toThrow(
      'needs an email or a domain',
    );
    await expect(addSuppression(db, { email: '  ', domain: '', reason: 'manual' })).rejects.toThrow(
      'needs an email or a domain',
    );
  });

  it('an address without a domain part is checked as an email only', async () => {
    expect(await suppressionStatus(db, `nodomain-${uniq()}`)).toEqual({
      email: false,
      domain: false,
    });
  });
});
