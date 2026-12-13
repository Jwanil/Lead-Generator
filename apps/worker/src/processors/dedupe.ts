import { decideMatch, classifyWebsite, matchText, normaliseDomain } from '@leadgen/core/dedupe';
import { ACTIVITY_TYPES, CURRENCY_BY_COUNTRY } from '@leadgen/core/domain';
import { cityTier, timezoneFor } from '@leadgen/core/geo';
import { toE164 } from '@leadgen/core/format';
import { BudgetExceededError } from '@leadgen/core/usage';
import { recordActivity } from '@leadgen/db/repo/activity';
import {
  ensureLead,
  findCompanyIdByPlaceId,
  findMatchCandidates,
  insertCompanyFromPlace,
  loadCampaignForDiscovery,
  mergePlaceIntoCompany,
  withDedupeLock,
  type PlaceCompanyFields,
} from '@leadgen/db/repo/discovery';
import { jobIds } from '@leadgen/integrations';
import type { PlaceDetails } from '@leadgen/integrations/places';
import type { Processor, WorkerDeps } from '../deps';

const GENERIC_TYPES = new Set(['point_of_interest', 'establishment', 'store', 'health', 'food']);

function component(d: PlaceDetails, type: string) {
  return d.addressComponents.find((c) => c.types.includes(type));
}

const yyyymmdd = (d: Date) => d.toISOString().slice(0, 10).replaceAll('-', '');

/**
 * One place id to a company and lead. A known id (or alias) only ensures the lead and makes
 * no Places call. `Decision:` temporarily closed places are skipped too; a later discovery
 * run picks them up once they reopen.
 */
export function createDedupeProcessor(deps: WorkerDeps): Processor<'dedupe'> {
  return async (job) => {
    const { campaignId, placeId, city, via } = job.data;
    const { db, logger } = deps;
    const campaign = await loadCampaignForDiscovery(db, campaignId);
    if (!campaign) {
      logger.warn({ campaignId, placeId }, 'dedupe: campaign not found');
      return;
    }
    const finishLead = async (companyId: string, matchedVia: string) => {
      const { leadId, created } = await ensureLead(db, companyId, campaignId);
      if (!created) return;
      await recordActivity(db, {
        leadId,
        actor: 'system',
        type: ACTIVITY_TYPES.leadCreated,
        payload: { campaignId, via, matchedVia },
      });
      await deps.enqueue(
        'enrich',
        'company',
        { companyId, leadId },
        { jobId: jobIds.enrich(leadId) },
      );
    };

    const known = await findCompanyIdByPlaceId(db, placeId);
    if (known) {
      await finishLead(known, 'place_id');
      return;
    }

    let d: PlaceDetails | null;
    try {
      d = await deps.integrations.places.details(placeId, { campaignId });
    } catch (err) {
      if (!(err instanceof BudgetExceededError)) throw err;
      const now = deps.now();
      const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
      await deps.enqueue('dedupe', 'place', job.data, {
        jobId: `${jobIds.dedupe(campaignId, placeId)}.b${yyyymmdd(new Date(nextMidnight))}`,
        delay: nextMidnight - now.getTime(),
      });
      logger.info({ campaignId, placeId, budgetKey: err.key }, 'dedupe deferred by budget');
      return;
    }
    if (!d || d.businessStatus !== 'OPERATIONAL') {
      logger.info({ placeId, status: d?.businessStatus ?? 'gone' }, 'dedupe: place skipped');
      return;
    }

    const country = campaign.country;
    const region = component(d, 'administrative_area_level_1')?.shortText ?? null;
    const placeCity = component(d, 'locality')?.longText ?? city;
    const websiteUrl = d.websiteUri;
    const f: PlaceCompanyFields = {
      placeId,
      name: d.displayName,
      phoneE164: d.nationalPhoneNumber ? toE164(d.nationalPhoneNumber, country) : null,
      addressText: d.formattedAddress,
      websiteUrl,
      category: d.types.find((t) => !GENERIC_TYPES.has(t)) ?? campaign.industries[0] ?? null,
      country,
      region,
      city: placeCity,
      timezone: timezoneFor(country, region),
      currency: (CURRENCY_BY_COUNTRY as Record<string, string>)[country] ?? null,
      cityTier: placeCity ? cityTier(country, placeCity) : null,
      domain: normaliseDomain(websiteUrl),
      matchText: matchText(d.displayName, d.formattedAddress),
      hasWebsite: classifyWebsite(websiteUrl) === 'own',
    };

    const out = await withDedupeLock(db, `dedupe.${country}`, async (tx) => {
      // Another job may have just merged this id as an alias.
      const raced = await findCompanyIdByPlaceId(tx, placeId);
      const decision = raced
        ? ({ companyId: raced, via: 'place_id' } as const)
        : decideMatch(
            await findMatchCandidates(tx, {
              country,
              domain: f.domain,
              phoneE164: f.phoneE164,
              matchText: f.matchText,
            }),
          );
      let companyId: string;
      if (decision) {
        companyId = decision.companyId;
        if (!raced) await mergePlaceIntoCompany(tx, companyId, f, deps.now());
      } else {
        companyId = await insertCompanyFromPlace(tx, f, deps.now());
      }
      const { leadId, created } = await ensureLead(tx, companyId, campaignId);
      const matchedVia = decision?.via ?? 'new';
      if (created) {
        await recordActivity(tx, {
          leadId,
          actor: 'system',
          type: ACTIVITY_TYPES.leadCreated,
          payload: { campaignId, via, matchedVia },
        });
      }
      return { companyId, leadId, created };
    });
    if (out.created) {
      await deps.enqueue(
        'enrich',
        'company',
        { companyId: out.companyId, leadId: out.leadId },
        { jobId: jobIds.enrich(out.leadId) },
      );
    }
  };
}
