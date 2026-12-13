// Discovery and dedupe persistence (Task 18). Places terms: only place_id is permanent; the
// working copies name, phone and address (source 'places') are refreshed within 30 days.
import { and, eq, sql } from 'drizzle-orm';
import { FUZZY_THRESHOLD, mergeField, type MatchCandidates } from '@leadgen/core/dedupe';
import type { FieldSource } from '@leadgen/core/domain';
import type { CampaignLocation } from '@leadgen/core/geo';
import type { Db } from '../client';
import { campaign, company, lead } from '../schema';
import type { DbOrTx } from './activity';

export interface DiscoveryCampaign {
  id: string;
  name: string;
  country: string;
  industries: string[];
  placeTypes: string[];
  locations: CampaignLocation[];
  radiusM: number | null;
  status: string;
}

export interface DiscoverySummary {
  textQueries: number;
  textPages: number;
  nearbyCells: number;
  placeIdsFound: number;
  enqueued: number;
  stoppedBy: 'done' | 'budget' | 'paused';
  budgetKey?: string;
  finishedAt: string;
}

export interface PlaceCompanyFields {
  placeId: string;
  name: string;
  phoneE164: string | null;
  addressText: string | null;
  websiteUrl: string | null;
  category: string | null;
  country: string;
  region: string | null;
  city: string | null;
  timezone: string | null;
  currency: string | null;
  cityTier: number | null;
  domain: string | null;
  matchText: string;
  hasWebsite: boolean;
}

export async function loadCampaignForDiscovery(
  db: DbOrTx,
  campaignId: string,
): Promise<DiscoveryCampaign | null> {
  const [c] = await db.select().from(campaign).where(eq(campaign.id, campaignId));
  if (!c) return null;
  return {
    id: c.id,
    name: c.name,
    country: c.country,
    industries: c.industries,
    placeTypes: c.placeTypes,
    locations: Array.isArray(c.locations) ? (c.locations as CampaignLocation[]) : [],
    radiusM: c.radiusM,
    status: c.status,
  };
}

export async function saveResolvedLocations(
  db: DbOrTx,
  campaignId: string,
  locations: CampaignLocation[],
): Promise<void> {
  await db.update(campaign).set({ locations }).where(eq(campaign.id, campaignId));
}

export async function setCampaignActive(db: DbOrTx, campaignId: string): Promise<void> {
  await db
    .update(campaign)
    .set({ status: 'active' })
    .where(and(eq(campaign.id, campaignId), eq(campaign.status, 'draft')));
}

export async function recordDiscoveryRun(
  db: DbOrTx,
  campaignId: string,
  s: DiscoverySummary,
): Promise<void> {
  await db
    .update(campaign)
    .set({ lastDiscoveredAt: new Date(s.finishedAt), lastDiscovery: s })
    .where(eq(campaign.id, campaignId));
}

/** place_id = $1 OR $1 = ANY(alt_place_ids) */
export async function findCompanyIdByPlaceId(db: DbOrTx, placeId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: company.id })
    .from(company)
    .where(sql`${company.placeId} = ${placeId} OR ${placeId} = ANY(${company.altPlaceIds})`)
    .limit(1);
  return row?.id ?? null;
}

/**
 * Domain, phone and fuzzy (`match_text % $1` at FUZZY_THRESHOLD, uses
 * company_match_text_trgm_idx) candidates, all within `a.country`. `byPlaceId` is always null:
 * callers check findCompanyIdByPlaceId first.
 */
export async function findMatchCandidates(
  db: DbOrTx,
  a: { country: string; domain: string | null; phoneE164: string | null; matchText: string },
): Promise<MatchCandidates> {
  const run = async (tx: DbOrTx): Promise<MatchCandidates> => {
    const byDomain = a.domain
      ? (
          await tx
            .select({ id: company.id })
            .from(company)
            .where(and(eq(company.country, a.country), eq(company.domain, a.domain)))
            .orderBy(company.firstSeenAt, company.id)
        ).map((r) => r.id)
      : [];
    const byPhone = a.phoneE164
      ? (
          await tx
            .select({ id: company.id })
            .from(company)
            .where(and(eq(company.country, a.country), eq(company.phoneE164, a.phoneE164)))
            .orderBy(company.firstSeenAt, company.id)
        ).map((r) => r.id)
      : [];
    let fuzzy: MatchCandidates['fuzzy'] = [];
    if (a.matchText.trim()) {
      await tx.execute(
        sql`SELECT set_config('pg_trgm.similarity_threshold', ${String(FUZZY_THRESHOLD)}, true)`,
      );
      const res = await tx.execute<{ id: string; sim: number }>(
        sql`SELECT id, similarity(match_text, ${a.matchText}) AS sim
            FROM company
            WHERE country = ${a.country} AND match_text % ${a.matchText}
            ORDER BY sim DESC, id LIMIT 10`,
      );
      fuzzy = res.rows.map((r) => ({ companyId: r.id, similarity: Number(r.sim) }));
    }
    return { byPlaceId: null, byDomain, byPhone, fuzzy };
  };
  // SET LOCAL semantics need one transaction; reuse the caller's when it has one.
  if ('rollback' in db) return run(db);
  return (db as Db).transaction((tx) => run(tx));
}

export async function insertCompanyFromPlace(
  db: DbOrTx,
  f: PlaceCompanyFields,
  now: Date,
): Promise<string> {
  const [row] = await db
    .insert(company)
    .values({
      placeId: f.placeId,
      name: f.name,
      nameSource: 'places',
      phoneE164: f.phoneE164,
      phoneSource: f.phoneE164 ? 'places' : null,
      addressText: f.addressText,
      addressSource: f.addressText ? 'places' : null,
      websiteUrl: f.websiteUrl,
      websiteSource: f.websiteUrl ? 'places' : null,
      domain: f.domain,
      hasWebsite: f.hasWebsite,
      category: f.category,
      country: f.country,
      region: f.region,
      city: f.city,
      timezone: f.timezone,
      currency: f.currency,
      cityTier: f.cityTier,
      matchText: f.matchText,
      source: 'places',
      firstSeenAt: now,
      lastRefreshedAt: now,
    })
    .returning({ id: company.id });
  return row!.id;
}

/** Merge a Places duplicate (or refresh) into an existing company, manual > website > places. */
export async function mergePlaceIntoCompany(
  db: DbOrTx,
  companyId: string,
  f: PlaceCompanyFields,
  now: Date,
): Promise<void> {
  const [c] = await db.select().from(company).where(eq(company.id, companyId)).for('update');
  if (!c) throw new Error(`company not found: ${companyId}`);
  const inc = (value: string | null) => ({ value, source: 'places' as FieldSource });
  const name = mergeField({ value: c.name as string | null, source: c.nameSource }, inc(f.name));
  const phone = mergeField({ value: c.phoneE164, source: c.phoneSource }, inc(f.phoneE164));
  const address = mergeField({ value: c.addressText, source: c.addressSource }, inc(f.addressText));
  const website = mergeField({ value: c.websiteUrl, source: c.websiteSource }, inc(f.websiteUrl));
  const websiteChanged = website.value !== c.websiteUrl;
  const alts = new Set(c.altPlaceIds);
  if (c.placeId && f.placeId !== c.placeId) alts.add(f.placeId);
  await db
    .update(company)
    .set({
      name: name.value ?? c.name,
      nameSource: name.source ?? c.nameSource,
      phoneE164: phone.value,
      phoneSource: phone.source,
      addressText: address.value,
      addressSource: address.source,
      websiteUrl: website.value,
      websiteSource: website.source,
      ...(websiteChanged ? { domain: f.domain, hasWebsite: f.hasWebsite } : {}),
      placeId: c.placeId ?? f.placeId,
      altPlaceIds: [...alts],
      category: c.category ?? f.category,
      city: c.city ?? f.city,
      region: c.region ?? f.region,
      timezone: c.timezone ?? f.timezone,
      currency: c.currency ?? f.currency,
      cityTier: c.cityTier ?? f.cityTier,
      matchText: c.matchText ?? f.matchText,
      lastRefreshedAt: now,
    })
    .where(eq(company.id, companyId));
}

export async function ensureLead(
  db: DbOrTx,
  companyId: string,
  campaignId: string,
): Promise<{ leadId: string; created: boolean }> {
  const [ins] = await db
    .insert(lead)
    .values({ companyId, campaignId })
    .onConflictDoNothing()
    .returning({ id: lead.id });
  if (ins) return { leadId: ins.id, created: true };
  const [row] = await db
    .select({ id: lead.id })
    .from(lead)
    .where(and(eq(lead.companyId, companyId), eq(lead.campaignId, campaignId)));
  return { leadId: row!.id, created: false };
}

/** Serialises dedupe work per key (pg_advisory_xact_lock) so two jobs cannot both insert. */
export async function withDedupeLock<T>(
  db: Db,
  key: string,
  fn: (tx: DbOrTx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
    return fn(tx);
  });
}
