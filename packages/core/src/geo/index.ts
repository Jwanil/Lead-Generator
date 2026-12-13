/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 3 implements these */
// Task 2 stub. Task 3 replaces the bodies, not the signatures.

export interface LatLng {
  lat: number;
  lng: number;
}
export interface CampaignLocation {
  city: string;
  region?: string;
  center?: LatLng;
  radiusM?: number;
  /** ISO */
  resolvedAt?: string;
}
export interface GridCell {
  h3: string;
  center: LatLng;
  radiusM: number;
  resolution: number;
}

export const GRID: { startResolution: 7; maxResolution: 9; saturation: 20 } = {
  startResolution: 7,
  maxResolution: 9,
  saturation: 20,
};

export function planGrid(center: LatLng, radiusM: number): GridCell[] {
  throw new Error('not implemented: planGrid');
}

/** [] when cell.resolution >= GRID.maxResolution */
export function splitCell(cell: GridCell): GridCell[] {
  throw new Error('not implemented: splitCell');
}

export function cityTier(country: string, city: string): 1 | 2 | 3 | null {
  throw new Error('not implemented: cityTier');
}

export function timezoneFor(country: string, region: string | null): string | null {
  throw new Error('not implemented: timezoneFor');
}

/** true when center missing or resolvedAt older than 30 days */
export function needsReResolve(loc: CampaignLocation, now: Date): boolean {
  throw new Error('not implemented: needsReResolve');
}
