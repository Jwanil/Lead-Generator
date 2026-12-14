import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { company, contact, lead, message, suppression } from '@leadgen/db';
import {
  insertCompanyLead,
  insertContact,
  insertLead,
  insertMessage,
  resetData,
} from '@leadgen/db/testing';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../../testing';
import { createRetentionHandler } from './retention';

let deps: TestWorkerDeps;
beforeEach(async () => {
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
});
afterEach(() => deps.close());

const OLD = new Date('2025-12-10T10:00:00Z');
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );
async function shots(companyId: string) {
  const dir = join(deps.dataDir, 'screenshots', companyId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'home.png'), 'x');
  return dir;
}
const run = () => runJob(createRetentionHandler(deps), 'retention', {});

describe('retention', () => {
  it('deletes an old IN lost lead with company, contacts, messages and screenshots; keeps suppression', async () => {
    // suppression is insert-only and never reset: use a unique email per run
    const supEmail = `stay-${Date.now()}-${Math.random().toString(36).slice(2)}@retention.example`;
    await deps.db.insert(suppression).values({ email: supEmail, reason: 'manual' });
    const supBefore = await deps.db.select().from(suppression);
    const a = await insertCompanyLead(deps.db, 'IN', { lead: { stage: 'lost', createdAt: OLD } });
    await insertContact(deps.db, { companyId: a.company.id });
    await insertMessage(deps.db, { leadId: a.lead.id, direction: 'out' });
    const dir = await shots(a.company.id);
    await run();
    expect(await deps.db.select().from(company).where(eq(company.id, a.company.id))).toHaveLength(
      0,
    );
    expect(await deps.db.select().from(contact)).toHaveLength(0);
    expect(await deps.db.select().from(message)).toHaveLength(0);
    expect(await exists(dir)).toBe(false);
    expect(await deps.db.select().from(suppression)).toEqual(supBefore);
    expect(
      await deps.db.select().from(suppression).where(eq(suppression.email, supEmail)),
    ).toHaveLength(1);
  });

  it('keeps a US won lead of the same age and a recent lead', async () => {
    const won = await insertCompanyLead(deps.db, 'US', { lead: { stage: 'won', createdAt: OLD } });
    const recent = await insertCompanyLead(deps.db, 'US', {
      lead: { stage: 'lost', createdAt: new Date('2026-12-01T00:00:00Z') },
    });
    const dir = await shots(won.company.id);
    await run();
    expect(await deps.db.select().from(lead)).toHaveLength(2);
    expect(await exists(dir)).toBe(true);
    expect(recent.lead.id).toBeTruthy();
  });

  it('deletes the old lead but keeps a company that has another, newer lead', async () => {
    const a = await insertCompanyLead(deps.db, 'US', {
      lead: { stage: 'lost', createdAt: OLD },
      campaign: true,
    });
    const newer = await insertLead(deps.db, {
      companyId: a.company.id,
      campaignId: null,
      createdAt: new Date('2026-12-10T00:00:00Z'),
    });
    const dir = await shots(a.company.id);
    await run();
    const leads = await deps.db.select().from(lead);
    expect(leads.map((l) => l.id)).toEqual([newer.id]);
    expect(await deps.db.select().from(company)).toHaveLength(1);
    expect(await exists(dir)).toBe(true);
  });
});
