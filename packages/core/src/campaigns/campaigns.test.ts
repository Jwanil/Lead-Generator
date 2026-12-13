import { describe, expect, it } from 'vitest';
import { NEED_SERVICES } from '../domain';
import { STARTER_CAMPAIGNS, textQueries } from './index';

describe('STARTER_CAMPAIGNS', () => {
  it('has 9 IN and 5 US starters with unique keys', () => {
    expect(STARTER_CAMPAIGNS.filter((c) => c.country === 'IN')).toHaveLength(9);
    expect(STARTER_CAMPAIGNS.filter((c) => c.country === 'US')).toHaveLength(5);
    expect(new Set(STARTER_CAMPAIGNS.map((c) => c.key)).size).toBe(14);
  });
  it('uses valid services and 2 metros each for US', () => {
    for (const c of STARTER_CAMPAIGNS) {
      expect(c.servicesFocus.length).toBeGreaterThan(0);
      for (const s of c.servicesFocus) expect(NEED_SERVICES).toContain(s);
      if (c.country === 'US') expect(c.locations).toHaveLength(2);
    }
    const inCities = new Set(
      STARTER_CAMPAIGNS.filter((c) => c.country === 'IN').flatMap((c) =>
        c.locations.map((l) => l.city),
      ),
    );
    expect([...inCities].sort()).toEqual(['Ahmedabad', 'Bengaluru', 'Mumbai', 'Pune']);
  });
});

describe('textQueries', () => {
  it('builds "industry in City, Region"', () => {
    const location = { city: 'Ahmedabad', region: 'Gujarat' };
    expect(textQueries({ industries: ['dental clinics'], locations: [location] })).toEqual([
      { query: 'dental clinics in Ahmedabad, Gujarat', location },
    ]);
  });
  it('omits region when absent and crosses industries x locations', () => {
    const r = textQueries({
      industries: ['a', 'b'],
      locations: [{ city: 'X' }, { city: 'Y', region: 'Z' }],
    });
    expect(r.map((q) => q.query)).toEqual(['a in X', 'b in X', 'a in Y, Z', 'b in Y, Z']);
  });
});
