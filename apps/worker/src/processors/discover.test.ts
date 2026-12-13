import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { GRID, planGrid, splitCell } from '@leadgen/core/geo';
import { campaign } from '@leadgen/db';
import { insertCampaign, resetData } from '@leadgen/db/testing';
import { FakePlacesClient } from '@leadgen/integrations/places';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createDiscoverProcessor } from './discover';

let deps: TestWorkerDeps;
beforeEach(async () => {
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
});
afterAll(async () => {
  await deps?.close();
});

const run = (campaignId: string) =>
  runJob(createDiscoverProcessor(deps), 'run', { campaignId, requestedBy: null });
const lastDiscovery = async (id: string) =>
  (await deps.db.select().from(campaign).where(eq(campaign.id, id)))[0]!;

describe('discover', () => {
  it('a paused campaign stops without calling Places', async () => {
    const calls: string[] = [];
    deps.integrations.places = new (class extends FakePlacesClient {
      override async textSearch(r: Parameters<FakePlacesClient['textSearch']>[0]) {
        calls.push('text');
        return super.textSearch(r);
      }
    })();
    const c = await insertCampaign(deps.db, { country: 'IN', status: 'paused' });
    await run(c.id);
    expect(calls).toEqual([]);
    expect((await lastDiscovery(c.id)).lastDiscovery).toMatchObject({ stoppedBy: 'paused' });
    expect(deps.enqueued).toHaveLength(0);
  });

  it('activates a draft campaign', async () => {
    const c = await insertCampaign(deps.db, {
      country: 'IN',
      status: 'draft',
      locations: [{ city: 'Ahmedabad', region: 'Gujarat' }],
    });
    await run(c.id);
    expect((await lastDiscovery(c.id)).status).toBe('active');
  });

  it('splits a saturated grid cell into its children and enqueues each id once', async () => {
    const first = planGrid({ lat: 23.0225, lng: 72.5714 }, 1000)[0]!;
    const children = splitCell(first);
    expect(children).toHaveLength(7);
    let n = 0;
    const cellsSearched: string[] = [];
    const sat = Array.from({ length: GRID.saturation }, (_, i) => `FAKE_IN_S${i}`);
    deps.integrations.places = new (class extends FakePlacesClient {
      override async nearbySearch(r: Parameters<FakePlacesClient['nearbySearch']>[0]) {
        cellsSearched.push(`${r.center.lat.toFixed(5)},${r.center.lng.toFixed(5)}`);
        n++;
        return n === 1 ? sat : [`FAKE_IN_C${n}`, 'FAKE_IN_C2', 'FAKE_IN_C3'];
      }
    })();
    const c = await insertCampaign(deps.db, {
      country: 'IN',
      industries: [],
      placeTypes: ['dentist'],
      radiusM: 1000,
      locations: [{ city: 'Ahmedabad', region: 'Gujarat' }],
    });
    await run(c.id);
    const cells = planGrid({ lat: 23.0225, lng: 72.5714 }, 1000);
    expect(cellsSearched.length).toBe(cells.length + 7);
    const ids = deps.enqueued.filter((j) => j.queue === 'dedupe').map((j) => j.opts!.jobId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(`dedupe.${c.id}.FAKE_IN_S0`);
    expect((await lastDiscovery(c.id)).lastDiscovery).toMatchObject({
      nearbyCells: cells.length + 7,
      stoppedBy: 'done',
    });
  });
});
