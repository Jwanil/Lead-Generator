/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 3 implements these */
// Task 2 stub. Task 3 replaces the bodies, not the signatures.
import type { NeedService } from '../domain';
import type { CampaignLocation } from '../geo';

export interface StarterCampaign {
  key: string;
  name: string;
  country: 'IN' | 'US';
  industries: string[];
  placeTypes: string[];
  locations: CampaignLocation[];
  servicesFocus: NeedService[];
}

/** Task 3 fills in the 9 IN and 5 US starters. */
export const STARTER_CAMPAIGNS: readonly StarterCampaign[] = [];

export function textQueries(c: {
  industries: string[];
  locations: CampaignLocation[];
}): { query: string; location: CampaignLocation }[] {
  throw new Error('not implemented: textQueries');
}
