import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { LeadFilters, LeadSort } from '@leadgen/core/export';
import { message, needSignal } from '../schema';
import {
  createTestDb,
  insertCompanyLead,
  insertCampaign,
  insertCompany,
  insertLead,
  resetData,
} from '../testing';
import { filterOptions, leadFilterWhere, leadOrderBy, queryLeads } from './leads-query';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const BY_CONV: LeadSort = { key: 'conversion', dir: 'desc' };
async function ids(filters: LeadFilters, sort: LeadSort = BY_CONV) {
  const r = await queryLeads(db, { filters, sort, page: 1, pageSize: 100 });
  return r.rows.map((x) => x.id);
}

async function seed() {
  const inA = await insertCompanyLead(db, 'IN', {
    company: { name: 'दंत चिकित्सा केंद्र', domain: 'dant-kendra.example' },
    lead: { grade: 'A', conversionScore: 80, fitScore: 70, stage: 'qualified' },
    campaign: true,
  });
  const inC = await insertCompanyLead(db, 'IN', {
    company: { name: 'Sample Dental Care' },
    lead: { grade: 'C', conversionScore: 40, stage: 'new' },
  });
  const usA = await insertCompanyLead(db, 'US', {
    company: { name: 'Acme Plumbing' },
    lead: { grade: 'A', conversionScore: 80, stage: 'new' },
    campaign: true,
  });
  const usNull = await insertCompanyLead(db, 'US', {
    company: { name: 'Zed Plumbing', city: 'Dallas' },
    lead: { grade: null, conversionScore: null },
  });
  await db.insert(needSignal).values([
    { leadId: inA.lead.id, service: 'website', evidence: 'e', confidence: 0.8, source: 'rule' },
    { leadId: inC.lead.id, service: 'website', evidence: 'e', confidence: 0.3, source: 'rule' },
    { leadId: usA.lead.id, service: 'seo_local', evidence: 'e', confidence: 0.5, source: 'llm' },
  ]);
  return { inA, inC, usA, usNull };
}

describe('queryLeads filters (IN and US)', () => {
  it('filters by country, grade and stage', async () => {
    const s = await seed();
    expect(await ids({ country: ['IN'] })).toEqual([s.inA.lead.id, s.inC.lead.id]);
    expect((await ids({ country: ['US'] })).sort()).toEqual(
      [s.usA.lead.id, s.usNull.lead.id].sort(),
    );
    expect((await ids({ grade: ['A'] })).sort()).toEqual([s.inA.lead.id, s.usA.lead.id].sort());
    expect(await ids({ grade: ['A'], country: ['US'] })).toEqual([s.usA.lead.id]);
    expect(await ids({ stage: ['qualified'] })).toEqual([s.inA.lead.id]);
  });

  it('filters by service using need rows with confidence >= 0.5', async () => {
    const s = await seed();
    expect(await ids({ service: ['website'] })).toEqual([s.inA.lead.id]);
    expect(await ids({ service: ['seo_local'] })).toEqual([s.usA.lead.id]);
    expect(await ids({ service: ['website', 'seo_local'] })).toHaveLength(2);
  });

  it('filters by city, campaign, min conversion', async () => {
    const s = await seed();
    expect(await ids({ city: ['Dallas'] })).toEqual([s.usNull.lead.id]);
    expect(await ids({ campaignId: [s.inA.campaign!.id] })).toEqual([s.inA.lead.id]);
    expect((await ids({ minConversion: 50 })).sort()).toEqual(
      [s.inA.lead.id, s.usA.lead.id].sort(),
    );
  });

  it('searches name or domain, case-insensitively, Devanagari included', async () => {
    const s = await seed();
    expect(await ids({ q: 'acme' })).toEqual([s.usA.lead.id]);
    expect(await ids({ q: 'DANT-KENDRA' })).toEqual([s.inA.lead.id]);
    expect(await ids({ q: 'चिकित्सा' })).toEqual([s.inA.lead.id]);
    expect(await ids({ q: '100%' })).toEqual([]);
  });

  it('exposes leadFilterWhere for the export query', async () => {
    await seed();
    expect(leadFilterWhere({})).toBeDefined();
    expect(leadOrderBy(BY_CONV).length).toBeGreaterThan(1);
  });
});

describe('queryLeads sort and paging', () => {
  it('sorts conversion desc with nulls last and ties by id', async () => {
    const s = await seed();
    const got = await ids({});
    const tied = [s.inA.lead.id, s.usA.lead.id].sort();
    expect(got).toEqual([...tied, s.inC.lead.id, s.usNull.lead.id]);
  });

  it('sorts asc with nulls still last', async () => {
    const s = await seed();
    const got = await ids({}, { key: 'conversion', dir: 'asc' });
    expect(got[0]).toBe(s.inC.lead.id);
    expect(got[3]).toBe(s.usNull.lead.id);
  });

  it('sorts by grade (A best first when desc) and by name', async () => {
    const s = await seed();
    const g = await ids({}, { key: 'grade', dir: 'desc' });
    expect(g.slice(0, 2).sort()).toEqual([s.inA.lead.id, s.usA.lead.id].sort());
    expect(g[2]).toBe(s.inC.lead.id);
    expect(g[3]).toBe(s.usNull.lead.id);
    const n = await ids({}, { key: 'name', dir: 'asc' });
    expect(n[0]).toBe(s.usA.lead.id); // Acme
  });

  it('pages and reports the total', async () => {
    for (let i = 0; i < 30; i++)
      await insertCompanyLead(db, i % 2 ? 'IN' : 'US', { lead: { conversionScore: i } });
    const p1 = await queryLeads(db, { filters: {}, sort: BY_CONV, page: 1, pageSize: 25 });
    const p2 = await queryLeads(db, { filters: {}, sort: BY_CONV, page: 2, pageSize: 25 });
    expect(p1.total).toBe(30);
    expect(p1.rows).toHaveLength(25);
    expect(p2.rows).toHaveLength(5);
    expect(new Set([...p1.rows, ...p2.rows].map((r) => r.id)).size).toBe(30);
  });
});

describe('LeadRow fields', () => {
  it('returns reasons, services, campaign, last contact and the time zone', async () => {
    const reasons = [{ code: 'no_site', text: 'No website', points: 20 }];
    const a = await insertCompanyLead(db, 'IN', {
      lead: { grade: 'B', conversionScore: 60, scoreExplanation: { reasons } },
      campaign: true,
    });
    await db.insert(needSignal).values([
      { leadId: a.lead.id, service: 'website', evidence: 'e', confidence: 0.9, source: 'rule' },
      { leadId: a.lead.id, service: 'booking', evidence: 'e', confidence: 0.2, source: 'rule' },
    ]);
    const sent = new Date('2026-12-01T10:00:00Z');
    await db.insert(message).values({ leadId: a.lead.id, direction: 'out', sentAt: sent });
    const r = await queryLeads(db, { filters: {}, sort: BY_CONV, page: 1, pageSize: 50 });
    const row = r.rows[0]!;
    expect(row.reasons).toEqual(reasons);
    expect(row.services).toEqual(['website']);
    expect(row.campaignName).toBe(a.campaign!.name);
    expect(row.lastContactAt).toEqual(sent);
    expect(row.timezone).toBe('Asia/Kolkata');
    expect(row.nameSource).toBe('places');
    expect(row.country).toBe('IN');
  });

  it('gives empty arrays and nulls for an unscored lead', async () => {
    const co = await insertCompany(db, 'US');
    await insertLead(db, { companyId: co.id });
    const row = (await queryLeads(db, { filters: {}, sort: BY_CONV, page: 1, pageSize: 25 }))
      .rows[0]!;
    expect(row.reasons).toEqual([]);
    expect(row.services).toEqual([]);
    expect(row.campaignName).toBeNull();
    expect(row.lastContactAt).toBeNull();
  });
});

describe('filterOptions', () => {
  it('lists distinct cities per country and campaigns', async () => {
    await seed();
    await insertCampaign(db, { country: 'US', name: 'Alpha' });
    const o = await filterOptions(db);
    expect(o.cities).toContainEqual({ country: 'IN', city: 'Ahmedabad' });
    expect(o.cities).toContainEqual({ country: 'US', city: 'Austin' });
    expect(o.cities).toContainEqual({ country: 'US', city: 'Dallas' });
    expect(o.cities.filter((c) => c.city === 'Ahmedabad')).toHaveLength(1);
    expect(o.campaigns.map((c) => c.name)).toContain('Alpha');
  });
});
