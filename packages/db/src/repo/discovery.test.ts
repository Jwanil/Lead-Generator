import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { matchText } from '@leadgen/core/dedupe';
import { company, lead } from '../schema';
import { createTestDb, insertCampaign, insertCompany, resetData } from '../testing';
import {
  ensureLead,
  findCompanyIdByPlaceId,
  findMatchCandidates,
  insertCompanyFromPlace,
  loadCampaignForDiscovery,
  mergePlaceIntoCompany,
  recordDiscoveryRun,
  saveResolvedLocations,
  withDedupeLock,
  type PlaceCompanyFields,
} from './discovery';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const NOW = new Date('2026-12-14T05:30:00Z');

const fields = (o: Partial<PlaceCompanyFields> = {}): PlaceCompanyFields => ({
  placeId: 'FAKE_X_001',
  name: 'Fake Smile Dental Clinic',
  phoneE164: null,
  addressText: 'CG Road, Ahmedabad',
  websiteUrl: null,
  category: 'dentist',
  country: 'IN',
  region: 'GJ',
  city: 'Ahmedabad',
  timezone: 'Asia/Kolkata',
  currency: 'INR',
  cityTier: 1,
  domain: null,
  matchText: matchText('Smile Dental Clinic', 'CG Road, Ahmedabad'),
  hasWebsite: false,
  ...o,
});

describe.each(['IN', 'US'] as const)('findMatchCandidates (%s)', (preset) => {
  it('matches by domain and phone within the same country only', async () => {
    const a = await insertCompany(db, preset, {
      domain: 'match-one.example',
      phoneE164: '+15125550123',
    });
    const none = {
      country: preset,
      domain: null,
      phoneE164: null,
      matchText: 'zzz unrelated',
    };
    const byDomain = await findMatchCandidates(db, { ...none, domain: 'match-one.example' });
    const byPhone = await findMatchCandidates(db, { ...none, phoneE164: '+15125550123' });
    expect(byDomain.byDomain).toEqual([a.id]);
    expect(byPhone.byPhone).toEqual([a.id]);
    const other = preset === 'IN' ? 'US' : 'IN';
    const cross = await findMatchCandidates(db, {
      ...none,
      country: other,
      domain: 'match-one.example',
      phoneE164: '+15125550123',
    });
    expect(cross.byDomain).toEqual([]);
    expect(cross.byPhone).toEqual([]);
    expect(cross.byPlaceId).toBeNull();
  });
});

describe('findMatchCandidates fuzzy', () => {
  it('finds a fuzzy candidate above 0.85 in the same country only', async () => {
    const inCo = await insertCompany(db, 'IN', {
      matchText: matchText('Smile Dental Clinic', 'CG Road, Ahmedabad'),
    });
    await insertCompany(db, 'US', {
      matchText: matchText('Smile Dental Clinic', 'CG Road, Ahmedabad'),
    });
    const probe = matchText('Smile Dental Clinic.', 'C.G. Road, Ahmedabad');
    const r = await findMatchCandidates(db, {
      country: 'IN',
      domain: null,
      phoneE164: null,
      matchText: probe,
    });
    expect(r.fuzzy).toHaveLength(1);
    expect(r.fuzzy[0]!.companyId).toBe(inCo.id);
    expect(r.fuzzy[0]!.similarity).toBeGreaterThan(0.85);
  });

  it('keeps Devanagari names (similarity 1) and uses the trigram index', async () => {
    const mt = matchText('स्माइल डेंटल क्लिनिक', 'सीजी रोड, अहमदाबाद');
    const co = await insertCompany(db, 'IN', { matchText: mt });
    const r = await findMatchCandidates(db, {
      country: 'IN',
      domain: null,
      phoneE164: null,
      matchText: mt,
    });
    expect(r.fuzzy).toEqual([{ companyId: co.id, similarity: 1 }]);
    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      await tx.execute(sql`SET LOCAL pg_trgm.similarity_threshold = 0.85`);
      const res = await tx.execute<Record<string, string>>(
        sql`EXPLAIN SELECT id FROM company WHERE match_text % ${mt}`,
      );
      return res.rows.map((x) => Object.values(x)[0]).join('\n');
    });
    expect(plan).toContain('company_match_text_trgm_idx');
  });
});

describe('findCompanyIdByPlaceId', () => {
  it('finds by place_id and by alias', async () => {
    const co = await insertCompany(db, 'IN', {
      placeId: 'FAKE_IN_900',
      altPlaceIds: ['FAKE_IN_901'],
    });
    expect(await findCompanyIdByPlaceId(db, 'FAKE_IN_900')).toBe(co.id);
    expect(await findCompanyIdByPlaceId(db, 'FAKE_IN_901')).toBe(co.id);
    expect(await findCompanyIdByPlaceId(db, 'FAKE_IN_999')).toBeNull();
  });
});

describe('ensureLead', () => {
  it('creates one lead per company and campaign', async () => {
    const c = await insertCampaign(db, { country: 'IN' });
    const co = await insertCompany(db, 'IN');
    const a = await ensureLead(db, co.id, c.id);
    const b = await ensureLead(db, co.id, c.id);
    expect(a.created).toBe(true);
    expect(b).toEqual({ leadId: a.leadId, created: false });
    expect(await db.select().from(lead).where(eq(lead.companyId, co.id))).toHaveLength(1);
  });
});

describe('insert and merge', () => {
  it('inserts with places sources and merges aliases without overriding manual fields', async () => {
    const id = await insertCompanyFromPlace(
      db,
      fields({ phoneE164: '+917900000001', websiteUrl: 'https://a.example', domain: 'a.example' }),
      NOW,
    );
    const [row] = await db.select().from(company).where(eq(company.id, id));
    expect(row).toMatchObject({
      placeId: 'FAKE_X_001',
      source: 'places',
      nameSource: 'places',
      phoneSource: 'places',
      addressSource: 'places',
      websiteSource: 'places',
      hasWebsite: false,
      cityTier: 1,
    });
    await db
      .update(company)
      .set({ name: 'Manual Name', nameSource: 'manual' })
      .where(eq(company.id, id));
    await mergePlaceIntoCompany(db, id, fields({ placeId: 'FAKE_X_002', name: 'Other Name' }), NOW);
    await mergePlaceIntoCompany(db, id, fields({ placeId: 'FAKE_X_002' }), NOW);
    await mergePlaceIntoCompany(db, id, fields({ placeId: 'FAKE_X_001' }), NOW);
    const [after] = await db.select().from(company).where(eq(company.id, id));
    expect(after!.name).toBe('Manual Name');
    expect(after!.altPlaceIds).toEqual(['FAKE_X_002']);
    expect(after!.phoneE164).toBe('+917900000001');
  });
});

describe('campaign helpers', () => {
  it('loads, saves resolved locations and records the run', async () => {
    const c = await insertCampaign(db, { country: 'US' });
    const loaded = await loadCampaignForDiscovery(db, c.id);
    expect(loaded).toMatchObject({ id: c.id, country: 'US', status: 'active' });
    expect(await loadCampaignForDiscovery(db, '00000000-0000-0000-0000-000000000000')).toBeNull();
    await saveResolvedLocations(db, c.id, [
      { city: 'Austin', region: 'TX', center: { lat: 1, lng: 2 }, resolvedAt: NOW.toISOString() },
    ]);
    expect((await loadCampaignForDiscovery(db, c.id))!.locations[0]!.center).toEqual({
      lat: 1,
      lng: 2,
    });
    await recordDiscoveryRun(db, c.id, {
      textQueries: 1,
      textPages: 1,
      nearbyCells: 0,
      placeIdsFound: 3,
      enqueued: 3,
      stoppedBy: 'done',
      finishedAt: NOW.toISOString(),
    });
    const loaded2 = await db.execute<{ last_discovery: { enqueued: number } }>(
      sql`SELECT last_discovery, last_discovered_at FROM campaign WHERE id = ${c.id}`,
    );
    expect(loaded2.rows[0]!.last_discovery.enqueued).toBe(3);
  });

  it('withDedupeLock runs fn in a transaction', async () => {
    const r = await withDedupeLock(db, 'dedupe.IN', async (tx) => {
      const x = await tx.execute<{ one: number }>(sql`SELECT 1 AS one`);
      return x.rows[0]!.one;
    });
    expect(r).toBe(1);
  });
});
