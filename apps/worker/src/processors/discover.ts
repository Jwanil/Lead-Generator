import {
  GRID,
  needsReResolve,
  planGrid,
  splitCell,
  type CampaignLocation,
  type GridCell,
} from '@leadgen/core/geo';
import { textQueries } from '@leadgen/core/campaigns';
import { BudgetExceededError } from '@leadgen/core/usage';
import {
  loadCampaignForDiscovery,
  recordDiscoveryRun,
  saveResolvedLocations,
  setCampaignActive,
  type DiscoverySummary,
} from '@leadgen/db/repo/discovery';
import { jobIds } from '@leadgen/integrations';
import type { Processor, WorkerDeps } from '../deps';

const TEXT_MAX_PAGES = 3;
const DEFAULT_RADIUS_M = 5000;

/**
 * Finds place ids for a campaign (text search, then a geo grid when place types are set) and
 * enqueues one `dedupe` job per new id. `Decision:` the run summary goes to
 * campaign.last_discovery instead of an activity row, because no lead exists yet.
 */
export function createDiscoverProcessor(deps: WorkerDeps): Processor<'discover'> {
  return async (job) => {
    const { campaignId } = job.data;
    const { db, integrations, logger } = deps;
    const places = integrations.places;
    const campaign = await loadCampaignForDiscovery(db, campaignId);
    if (!campaign) {
      logger.warn({ campaignId }, 'discover: campaign not found');
      return;
    }
    const sum: DiscoverySummary = {
      textQueries: 0,
      textPages: 0,
      nearbyCells: 0,
      placeIdsFound: 0,
      enqueued: 0,
      stoppedBy: 'done',
      finishedAt: '',
    };
    const finish = async () => {
      sum.finishedAt = deps.now().toISOString();
      await recordDiscoveryRun(db, campaignId, sum);
    };
    if (campaign.status === 'paused' || campaign.status === 'archived') {
      sum.stoppedBy = 'paused';
      await finish();
      return;
    }
    if (campaign.status === 'draft') await setCampaignActive(db, campaignId);

    const ctx = { campaignId };
    const seen = new Set<string>();
    const enqueueId = async (placeId: string, city: string | null, via: 'text' | 'nearby') => {
      sum.placeIdsFound++;
      if (seen.has(placeId)) return;
      seen.add(placeId);
      await deps.enqueue(
        'dedupe',
        'place',
        { campaignId, placeId, city, via },
        { jobId: jobIds.dedupe(campaignId, placeId) },
      );
      sum.enqueued++;
    };

    try {
      // Resolve (or re-resolve) locations, saved once.
      const locations: CampaignLocation[] = [];
      let changed = false;
      for (const loc of campaign.locations) {
        if (!needsReResolve(loc, deps.now())) {
          locations.push(loc);
          continue;
        }
        const q = loc.region ? `${loc.city}, ${loc.region}` : loc.city;
        const r = await places.resolveLocation(q, campaign.country, ctx);
        if (r) {
          locations.push({ ...loc, center: r.center, resolvedAt: deps.now().toISOString() });
          changed = true;
        } else {
          logger.warn({ campaignId, city: loc.city }, 'discover: location not resolved');
          locations.push(loc);
        }
      }
      if (changed) await saveResolvedLocations(db, campaignId, locations);

      // Text search: up to 3 pages (60 ids) per query.
      for (const { query, location } of textQueries({ ...campaign, locations })) {
        sum.textQueries++;
        let pageToken: string | undefined;
        for (let page = 0; page < TEXT_MAX_PAGES; page++) {
          const r = await places.textSearch(
            { textQuery: query, regionCode: campaign.country, ...(pageToken ? { pageToken } : {}) },
            ctx,
          );
          sum.textPages++;
          for (const id of r.placeIds) await enqueueId(id, location.city, 'text');
          if (!r.nextPageToken) break;
          pageToken = r.nextPageToken;
        }
      }

      // Nearby search over a breadth-first geo grid; saturated cells are split.
      if (campaign.placeTypes.length > 0) {
        for (const loc of locations) {
          if (!loc.center) continue;
          const queue: GridCell[] = planGrid(
            loc.center,
            loc.radiusM ?? campaign.radiusM ?? DEFAULT_RADIUS_M,
          );
          while (queue.length > 0) {
            const cell = queue.shift()!;
            const ids = await places.nearbySearch(
              {
                center: cell.center,
                radiusM: cell.radiusM,
                includedTypes: campaign.placeTypes,
                regionCode: campaign.country,
              },
              ctx,
            );
            sum.nearbyCells++;
            if (ids.length >= GRID.saturation) queue.push(...splitCell(cell));
            for (const id of ids) await enqueueId(id, loc.city, 'nearby');
          }
        }
      }
    } catch (err) {
      if (!(err instanceof BudgetExceededError)) throw err;
      sum.stoppedBy = 'budget';
      sum.budgetKey = err.key;
      logger.info({ campaignId, budgetKey: err.key }, 'discover stopped by budget');
    }
    await finish();
  };
}
