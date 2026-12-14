import { BudgetExceededError } from '@leadgen/core/usage';
import {
  purgeStalePlacesFields,
  refreshPlacesFields,
  stalePlacesCompanies,
} from '@leadgen/db/repo/maintenance';
import type { Processor, WorkerDeps } from '../../deps';

export const PLACES_REFRESH_BATCH = 200;

/**
 * Daily: re-reads Place Details (inside the google_places:details budget, which the Places
 * client enforces) for up to 200 companies whose places-sourced name, phone or address is
 * 30 days old, merging with mergeField. A budget stop ends the batch; companies still older
 * than 30 days afterwards have their places-sourced fields blanked (Places terms). place_id
 * is kept. Only ids and counts are logged.
 */
export function createPlacesRefreshHandler(deps: WorkerDeps): Processor<'maintenance'> {
  return async () => {
    const stale = await stalePlacesCompanies(deps.db, deps.now(), PLACES_REFRESH_BATCH);
    let refreshed = 0;
    let gone = 0;
    let stoppedBy: 'done' | 'budget' = 'done';
    for (const c of stale) {
      try {
        const d = await deps.integrations.places.details(c.placeId);
        await refreshPlacesFields(deps.db, c.id, d, deps.now());
        if (d) refreshed++;
        else gone++;
      } catch (err) {
        if (err instanceof BudgetExceededError) {
          stoppedBy = 'budget';
          break;
        }
        throw err;
      }
    }
    const purged = await purgeStalePlacesFields(deps.db, deps.now());
    deps.logger.info(
      {
        queue: 'maintenance',
        job: 'places-refresh',
        candidates: stale.length,
        refreshed,
        gone,
        purged,
        stoppedBy,
      },
      'places refresh done',
    );
  };
}
