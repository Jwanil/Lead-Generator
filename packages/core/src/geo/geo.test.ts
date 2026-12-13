import { describe, expect, it } from 'vitest';
import { cellToLatLng, getHexagonEdgeLengthAvg, getResolution, latLngToCell } from 'h3-js';
import { GRID, cityTier, needsReResolve, planGrid, splitCell, timezoneFor } from './index';

function distM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const r = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(r(b.lat - a.lat) / 2) ** 2 +
    Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

describe('planGrid', () => {
  const center = { lat: 23.0225, lng: 72.5714 };
  const cells = planGrid(center, 5000);
  it('uses resolution 7 and includes the centre cell', () => {
    expect(cells.every((c) => c.resolution === 7)).toBe(true);
    expect(cells.map((c) => c.h3)).toContain(latLngToCell(center.lat, center.lng, 7));
  });
  it('keeps every cell within radius + cell radius', () => {
    for (const c of cells) expect(distM(center, c.center)).toBeLessThanOrEqual(5000 + c.radiusM);
  });
  it('sets radiusM from the average edge length x 1.05', () => {
    expect(cells[0]!.radiusM).toBe(Math.ceil(getHexagonEdgeLengthAvg(7, 'm') * 1.05));
  });
  it('plans 40-120 cells for Austin at 10 km', () => {
    const n = planGrid({ lat: 30.2672, lng: -97.7431 }, 10000).length;
    expect(n).toBeGreaterThanOrEqual(40);
    expect(n).toBeLessThanOrEqual(120);
  });
});

describe('splitCell', () => {
  it('splits res 7 into 7 res-8 cells and res 9 into none', () => {
    const [cell] = planGrid({ lat: 30.2672, lng: -97.7431 }, 1000);
    const kids = splitCell(cell!);
    expect(kids).toHaveLength(7);
    expect(kids.every((k) => k.resolution === 8 && getResolution(k.h3) === 8)).toBe(true);
    const grand = splitCell(kids[0]!);
    expect(grand.every((k) => k.resolution === 9)).toBe(true);
    expect(splitCell(grand[0]!)).toEqual([]);
    expect(GRID.maxResolution).toBe(9);
    expect(cellToLatLng(grand[0]!.h3)).toBeDefined();
  });
});

describe('cityTier', () => {
  it.each([
    ['IN', 'Ahmedabad', 1],
    ['IN', 'Pune', 1],
    ['IN', 'Rajkot', 2],
    ['IN', 'Bhuj', 3],
    ['US', 'Austin', 1],
    ['US', 'Abilene', 2],
    ['GB', 'London', null],
    ['IN', 'AHMEDABAD', 1],
    ['IN', 'Bangalore', 1],
    ['IN', 'Gurgaon', 2],
    ['US', 'Sán Antonio', 1],
  ] as const)('%s %s -> %s', (country, city, tier) => {
    expect(cityTier(country, city)).toBe(tier);
  });
});

describe('timezoneFor', () => {
  it.each([
    ['IN', 'Gujarat', 'Asia/Kolkata'],
    ['IN', null, 'Asia/Kolkata'],
    ['US', 'TX', 'America/Chicago'],
    ['US', 'CA', 'America/Los_Angeles'],
    ['US', 'NY', 'America/New_York'],
    ['US', 'AZ', 'America/Phoenix'],
    ['US', 'IN', 'America/Indiana/Indianapolis'],
    ['US', 'Texas', 'America/Chicago'],
    ['US', 'ZZ', null],
    ['US', null, null],
    ['GB', null, 'Europe/London'],
    ['FR', null, null],
  ] as const)('%s %s -> %s', (country, region, tz) => {
    expect(timezoneFor(country, region)).toBe(tz);
  });
});

describe('needsReResolve', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  it('is true when centre missing or older than 30 days', () => {
    expect(needsReResolve({ city: 'A' }, now)).toBe(true);
    const center = { lat: 1, lng: 1 };
    expect(needsReResolve({ city: 'A', center, resolvedAt: '2026-04-01T00:00:00Z' }, now)).toBe(
      true,
    );
    expect(needsReResolve({ city: 'A', center, resolvedAt: '2026-05-20T00:00:00Z' }, now)).toBe(
      false,
    );
  });
});
