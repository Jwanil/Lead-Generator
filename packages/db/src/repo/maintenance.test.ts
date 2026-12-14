import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { activity, appSetting, company, contact, exportLog, lead, suppression } from '../schema';
import { createTestDb } from '../test-helpers';
import { insertCompanyLead, insertContact, insertLead, insertMessage, resetData } from '../testing';
import {
  DELIVERABILITY,
  RETENTION_MONTHS,
  type PlaceDetailsFields,
  deleteLeadsAndOrphans,
  expiredExports,
  expiredLeads,
  markExportDeleted,
  markWarnedToday,
  mailboxDeliverability,
  pauseMailbox,
  purgeStalePlacesFields,
  refreshPlacesFields,
  stalePlacesCompanies,
} from './maintenance';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const NOW = new Date('2026-12-14T05:30:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const OLD = new Date('2025-12-10T10:00:00Z');

async function addActivity(leadId: string, at: Date) {
  await db.insert(activity).values({ leadId, actor: 'system', type: 'note', at });
}

describe('retention', () => {
  it('uses 12 months', () => expect(RETENTION_MONTHS).toBe(12));

  it('finds non-won leads idle for 12 months (IN lost, US won kept, recent kept)', async () => {
    const inLost = await insertCompanyLead(db, 'IN', { lead: { stage: 'lost', createdAt: OLD } });
    await addActivity(inLost.lead.id, OLD);
    const usWon = await insertCompanyLead(db, 'US', { lead: { stage: 'won', createdAt: OLD } });
    await addActivity(usWon.lead.id, OLD);
    const recent = await insertCompanyLead(db, 'US', { lead: { stage: 'lost', createdAt: OLD } });
    await addActivity(recent.lead.id, OLD);
    await addActivity(recent.lead.id, daysAgo(3));
    const noActivity = await insertCompanyLead(db, 'IN', {
      lead: { stage: 'new', createdAt: OLD },
    });
    const fresh = await insertCompanyLead(db, 'IN', {
      lead: { stage: 'new', createdAt: daysAgo(2) },
    });
    const got = await expiredLeads(db, NOW);
    expect(got.map((g) => g.leadId).sort()).toEqual([inLost.lead.id, noActivity.lead.id].sort());
    expect(got.find((g) => g.leadId === inLost.lead.id)!.companyId).toBe(inLost.company.id);
    expect(got.map((g) => g.leadId)).not.toContain(fresh.lead.id);
  });

  it('deletes leads and orphaned companies, keeps companies with another lead, never suppression', async () => {
    const keepEmail = `keep-${randomUUID()}@retention.example`;
    await db.insert(suppression).values({ email: keepEmail, reason: 'manual' });
    const a = await insertCompanyLead(db, 'IN', { lead: { stage: 'lost' }, campaign: true });
    await insertContact(db, { companyId: a.company.id });
    await insertMessage(db, { leadId: a.lead.id, direction: 'out' });
    const b = await insertCompanyLead(db, 'US', { lead: { stage: 'lost' }, campaign: true });
    const newer = await insertLead(db, { companyId: b.company.id, campaignId: null });
    const r = await deleteLeadsAndOrphans(db, [a.lead.id, b.lead.id]);
    expect(r.leads).toBe(2);
    expect(r.companies).toEqual([a.company.id]);
    expect(await db.select().from(company).where(eq(company.id, a.company.id))).toHaveLength(0);
    expect(await db.select().from(contact)).toHaveLength(0);
    expect(await db.select().from(company).where(eq(company.id, b.company.id))).toHaveLength(1);
    expect((await db.select().from(lead).where(eq(lead.id, newer.id))).length).toBe(1);
    const sup = await db.select().from(suppression).where(eq(suppression.email, keepEmail));
    expect(sup).toHaveLength(1);
  });

  it('is a no-op for an empty list', async () => {
    expect(await deleteLeadsAndOrphans(db, [])).toEqual({ leads: 0, companies: [] });
  });
});

describe('exports', () => {
  it('lists exports older than 30 days that are not deleted, and marks them', async () => {
    await db.insert(exportLog).values([
      { format: 'csv', rowCount: 1, at: daysAgo(31), filePath: '/x/old.csv' },
      { format: 'csv', rowCount: 1, at: daysAgo(29), filePath: '/x/new.csv' },
      { format: 'csv', rowCount: 1, at: daysAgo(40), filePath: null },
      {
        format: 'csv',
        rowCount: 1,
        at: daysAgo(50),
        filePath: '/x/gone.csv',
        deletedAt: daysAgo(10),
      },
    ]);
    const got = await expiredExports(db, NOW);
    expect(got.map((g) => g.filePath)).toEqual([null, '/x/old.csv']);
    await markExportDeleted(db, got[0]!.id, NOW);
    expect(await expiredExports(db, NOW)).toHaveLength(1);
    const [row] = await db.select().from(exportLog).where(eq(exportLog.id, got[0]!.id));
    expect(row!.deletedAt).toEqual(NOW);
  });
});

const details = (over: Partial<PlaceDetailsFields> = {}): PlaceDetailsFields => ({
  displayName: 'Renamed Dental',
  formattedAddress: '9 New Road, Ahmedabad',
  nationalPhoneNumber: '098765 00999',
  ...over,
});

describe('places refresh', () => {
  it('lists stale places companies oldest first within the limit', async () => {
    const stale = await insertCompanyLead(db, 'IN', { company: { lastRefreshedAt: daysAgo(31) } });
    const staler = await insertCompanyLead(db, 'US', { company: { lastRefreshedAt: daysAgo(60) } });
    await insertCompanyLead(db, 'US', { company: { lastRefreshedAt: daysAgo(5) } });
    await insertCompanyLead(db, 'US', {
      company: {
        lastRefreshedAt: daysAgo(90),
        nameSource: 'manual',
        phoneSource: 'manual',
        addressSource: 'manual',
        placeId: null,
      },
    });
    const got = await stalePlacesCompanies(db, NOW, 10);
    expect(got.map((g) => g.id)).toEqual([staler.company.id, stale.company.id]);
    expect(got[0]).toMatchObject({ country: 'US', city: 'Austin' });
    expect(await stalePlacesCompanies(db, NOW, 1)).toHaveLength(1);
  });

  it('merges refreshed details; manual values are untouched', async () => {
    const { company: c } = await insertCompanyLead(db, 'IN', {
      company: { lastRefreshedAt: daysAgo(31), phoneSource: 'manual' },
    });
    await refreshPlacesFields(db, c.id, details(), NOW);
    const [row] = await db.select().from(company).where(eq(company.id, c.id));
    expect(row!.name).toBe('Renamed Dental');
    expect(row!.addressText).toBe('9 New Road, Ahmedabad');
    expect(row!.phoneE164).toBe(c.phoneE164);
    expect(row!.lastRefreshedAt).toEqual(NOW);
  });

  it('refreshes a US phone to E.164', async () => {
    const { company: c } = await insertCompanyLead(db, 'US', {
      company: { lastRefreshedAt: daysAgo(31) },
    });
    await refreshPlacesFields(db, c.id, details({ nationalPhoneNumber: '(512) 555-0177' }), NOW);
    const [row] = await db.select().from(company).where(eq(company.id, c.id));
    expect(row!.phoneE164).toBe('+15125550177');
  });

  it('blanks places fields when the place is gone, keeping place_id', async () => {
    const { company: c } = await insertCompanyLead(db, 'US', {
      company: { lastRefreshedAt: daysAgo(31), addressSource: 'manual' },
    });
    await refreshPlacesFields(db, c.id, null, NOW);
    const [row] = await db.select().from(company).where(eq(company.id, c.id));
    expect(row).toMatchObject({
      name: 'Business in Austin',
      phoneE164: null,
      phoneSource: null,
      placeId: c.placeId,
      addressText: c.addressText,
    });
    expect(row!.lastRefreshedAt).toEqual(NOW);
  });

  it('purges places fields of companies still stale, leaving fresh and manual ones', async () => {
    const stale = await insertCompanyLead(db, 'IN', { company: { lastRefreshedAt: daysAgo(40) } });
    const manual = await insertCompanyLead(db, 'IN', {
      company: {
        lastRefreshedAt: daysAgo(40),
        nameSource: 'manual',
        phoneSource: 'manual',
        addressSource: 'manual',
      },
    });
    const fresh = await insertCompanyLead(db, 'US', { company: { lastRefreshedAt: daysAgo(2) } });
    expect(await purgeStalePlacesFields(db, NOW)).toBe(1);
    expect(await purgeStalePlacesFields(db, NOW)).toBe(0);
    const get = async (id: string) =>
      (await db.select().from(company).where(eq(company.id, id)))[0]!;
    expect(await get(stale.company.id)).toMatchObject({
      name: 'Business in Ahmedabad',
      phoneE164: null,
      addressText: null,
    });
    expect((await get(manual.company.id)).phoneE164).toBe(manual.company.phoneE164);
    expect((await get(fresh.company.id)).phoneE164).toBe(fresh.company.phoneE164);
  });
});

describe('deliverability data', () => {
  it('has the decided thresholds', () => {
    expect(DELIVERABILITY).toEqual({
      minSends: 20,
      windowDays: 7,
      pauseBounce: 0.05,
      pauseComplaint: 0.003,
      warnBounce: 0.02,
      warnComplaint: 0.001,
    });
  });

  it('counts sends, hard bounces and complaints per mailbox in the window', async () => {
    const { lead: l } = await insertCompanyLead(db, 'US');
    for (let i = 0; i < 3; i++)
      await insertMessage(db, {
        leadId: l.id,
        direction: 'out',
        mailboxId: 'us',
        sentAt: daysAgo(1),
      });
    await insertMessage(db, {
      leadId: l.id,
      direction: 'out',
      mailboxId: 'us',
      sentAt: daysAgo(9),
    });
    await insertMessage(db, {
      leadId: l.id,
      direction: 'out',
      mailboxId: 'in',
      sentAt: daysAgo(1),
    });
    await insertMessage(db, {
      leadId: l.id,
      direction: 'in',
      mailboxId: 'us',
      isBounce: true,
      bounceType: 'hard',
      receivedAt: daysAgo(1),
    });
    await insertMessage(db, {
      leadId: l.id,
      direction: 'in',
      mailboxId: 'us',
      isBounce: true,
      bounceType: 'soft',
      receivedAt: daysAgo(1),
    });
    await insertMessage(db, {
      leadId: l.id,
      direction: 'in',
      mailboxId: 'us',
      isComplaint: true,
      receivedAt: daysAgo(2),
    });
    const stats = await mailboxDeliverability(db, NOW);
    expect(stats.find((s) => s.id === 'us')).toMatchObject({
      sends: 3,
      hardBounces: 1,
      complaints: 1,
      paused: false,
    });
    expect(stats.find((s) => s.id === 'in')).toMatchObject({ sends: 1, hardBounces: 0 });
  });

  it('pauses a mailbox with a reason and warns once per mailbox per day', async () => {
    await pauseMailbox(db, 'us', 'Paused automatically: bounce rate 5.0% over 7 days');
    const stats = await mailboxDeliverability(db, NOW);
    expect(stats.find((s) => s.id === 'us')).toMatchObject({
      paused: true,
      pausedReason: 'Paused automatically: bounce rate 5.0% over 7 days',
    });
    expect(await markWarnedToday(db, 'us', NOW)).toBe(true);
    expect(await markWarnedToday(db, 'us', NOW)).toBe(false);
    expect(await markWarnedToday(db, 'in', NOW)).toBe(true);
    const keys = (await db.select().from(appSetting))
      .map((r) => r.key)
      .filter((k) => k.startsWith('deliverability_warned.'))
      .sort();
    expect(keys).toEqual([
      'deliverability_warned.in.2026-12-14',
      'deliverability_warned.us.2026-12-14',
    ]);
  });
});
