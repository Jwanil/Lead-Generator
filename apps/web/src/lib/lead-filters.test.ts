import { describe, expect, it } from 'vitest';
import type { LeadFilters, LeadSort } from '@leadgen/core/export';
import { parseLeadSearchParams, toLeadSearchParams } from './lead-filters';

const CAMPAIGN = '3f1b6c7e-8a4d-4b0e-9c55-0a1b2c3d4e5f';

describe('parseLeadSearchParams', () => {
  it('defaults to conversion desc, page 1, size 50', () => {
    const v = parseLeadSearchParams(new URLSearchParams());
    expect(v).toEqual({
      filters: {},
      sort: { key: 'conversion', dir: 'desc' },
      page: 1,
      pageSize: 50,
    });
  });

  it('round-trips every filter, with repeated keys for arrays', () => {
    const filters: LeadFilters = {
      country: ['IN', 'US'],
      grade: ['A', 'B'],
      stage: ['new', 'qualified'],
      service: ['website', 'seo_local'],
      city: ['Ahmedabad', 'Austin'],
      campaignId: [CAMPAIGN],
      q: 'दंत चिकित्सा',
      minConversion: 40,
    };
    const v = { filters, sort: { key: 'name', dir: 'asc' } as LeadSort, page: 3, pageSize: 25 };
    const sp = toLeadSearchParams(v);
    expect(sp.getAll('grade')).toEqual(['A', 'B']);
    expect(sp.toString()).toContain('grade=A&grade=B');
    expect(parseLeadSearchParams(new URLSearchParams(sp.toString()))).toEqual(v);
  });

  it('round-trips the defaults', () => {
    const v = parseLeadSearchParams(new URLSearchParams());
    expect(parseLeadSearchParams(toLeadSearchParams(v))).toEqual(v);
  });

  it('drops bad values', () => {
    const sp = new URLSearchParams(
      'grade=A&grade=Z&country=usa&country=us&stage=bogus&service=nope&campaignId=not-a-uuid' +
        '&minConversion=abc&sort=hax&dir=sideways&page=-4&pageSize=7&q=%20%20',
    );
    expect(parseLeadSearchParams(sp)).toEqual({
      filters: { grade: ['A'], country: ['US'] },
      sort: { key: 'conversion', dir: 'desc' },
      page: 1,
      pageSize: 50,
    });
  });

  it('clamps minConversion to 0..100', () => {
    expect(
      parseLeadSearchParams(new URLSearchParams('minConversion=250')).filters.minConversion,
    ).toBe(100);
    expect(
      parseLeadSearchParams(new URLSearchParams('minConversion=-3')).filters.minConversion,
    ).toBe(0);
  });
});
