import { describe, expect, it } from 'vitest';
import {
  FUZZY_THRESHOLD,
  classifyWebsite,
  decideMatch,
  matchText,
  mergeField,
  normaliseAddress,
  normaliseDomain,
  normaliseName,
  trigramSimilarity,
} from './index';

describe('normaliseName', () => {
  it('strips legal suffixes and punctuation', () => {
    expect(normaliseName('Sharma Dental Care Pvt. Ltd.')).toBe('sharma dental care');
    expect(normaliseName("Bob's Plumbing, LLC")).toBe('bobs plumbing');
  });
  it('keeps Devanagari letters and vowel signs (Review Focus 5)', () => {
    expect(normaliseName('शर्मा डेंटल')).toBe('शर्मा डेंटल');
    expect(normaliseName('शर्मा डेंटल केयर प्राइवेट लिमिटेड')).toContain('शर्मा');
  });
  it('folds Latin accents', () => {
    expect(normaliseName('Café Zoë Inc.')).toBe('cafe zoe');
  });
  it('fuzzy-matches Devanagari names despite punctuation', () => {
    const a = matchText('शर्मा डेंटल क्लिनिक', 'सैटेलाइट रोड, अहमदाबाद');
    const b = matchText('शर्मा डेंटल क्लिनिक!', 'सैटेलाइट रोड अहमदाबाद');
    expect(trigramSimilarity(a, b)).toBeGreaterThan(FUZZY_THRESHOLD);
    expect(trigramSimilarity(a, matchText('गुप्ता हॉस्पिटल', 'सूरत'))).toBeLessThan(0.5);
  });
  it('fuzzy-matches accented names', () => {
    expect(
      trigramSimilarity(matchText('Café Zoë', '1 Main St'), matchText('Cafe Zoe', '1 Main Street')),
    ).toBeGreaterThan(FUZZY_THRESHOLD);
  });
});

describe('domains and websites', () => {
  it('normalises domains', () => {
    expect(normaliseDomain('https://WWW.Example-Dental.example/contact')).toBe(
      'example-dental.example',
    );
    expect(normaliseDomain('shop.example')).toBe('shop.example');
    expect(normaliseDomain('https://facebook.com/x')).toBeNull();
    expect(normaliseDomain('https://m.facebook.com/x')).toBeNull();
    expect(normaliseDomain('https://wa.me/919800000001')).toBeNull();
    expect(normaliseDomain('https://www.justdial.com/x')).toBeNull();
    expect(normaliseDomain(null)).toBeNull();
  });
  it('classifies websites', () => {
    expect(classifyWebsite('https://wa.me/919800000001')).toBe('whatsapp');
    expect(classifyWebsite('https://api.whatsapp.com/send')).toBe('whatsapp');
    expect(classifyWebsite('https://www.justdial.com/x')).toBe('directory');
    expect(classifyWebsite('https://foo.business.site')).toBe('directory');
    expect(classifyWebsite('https://instagram.com/x')).toBe('social');
    expect(classifyWebsite(null)).toBe('none');
    expect(classifyWebsite('https://clinic.example')).toBe('own');
    expect(classifyWebsite('https://notfacebook.com')).toBe('own');
  });
});

describe('trigramSimilarity', () => {
  it('matches after address abbreviation expansion', () => {
    const a = matchText('Sharma Dental Care', 'Satellite Road, Ahmedabad, India');
    const b = matchText('Sharma Dental Care', 'Satellite Rd, Ahmedabad');
    expect(normaliseAddress('Satellite Rd')).toBe('satellite road');
    expect(trigramSimilarity(a, b)).toBeGreaterThan(0.85);
  });
  it('separates different plumbers on the same street', () => {
    const a = matchText("Bob's Plumbing LLC", '100 Main St, Austin, TX');
    const b = matchText('Lone Star Pipe Works', '102 Main St, Austin, TX');
    expect(trigramSimilarity(a, b)).toBeLessThan(0.85);
  });
  it('is 0 for two empty strings', () => {
    expect(trigramSimilarity('', '')).toBe(0);
  });
});

describe('decideMatch', () => {
  const none = { byPlaceId: null, byDomain: [], byPhone: [], fuzzy: [] };
  it('follows precedence place_id > domain > phone > fuzzy', () => {
    const all = {
      byPlaceId: 'p',
      byDomain: ['d1', 'd2'],
      byPhone: ['ph'],
      fuzzy: [{ companyId: 'f', similarity: 0.9 }],
    };
    expect(decideMatch(all)).toEqual({ companyId: 'p', via: 'place_id' });
    expect(decideMatch({ ...all, byPlaceId: null })).toEqual({ companyId: 'd1', via: 'domain' });
    expect(decideMatch({ ...all, byPlaceId: null, byDomain: [] })).toEqual({
      companyId: 'ph',
      via: 'phone',
    });
    expect(decideMatch({ ...none, fuzzy: all.fuzzy })).toEqual({
      companyId: 'f',
      via: 'fuzzy',
      similarity: 0.9,
    });
  });
  it('requires fuzzy similarity strictly above 0.85 and picks the highest', () => {
    expect(decideMatch({ ...none, fuzzy: [{ companyId: 'a', similarity: 0.85 }] })).toBeNull();
    expect(
      decideMatch({
        ...none,
        fuzzy: [
          { companyId: 'a', similarity: 0.86 },
          { companyId: 'b', similarity: 0.93 },
        ],
      })?.companyId,
    ).toBe('b');
    expect(decideMatch(none)).toBeNull();
  });
});

describe('mergeField', () => {
  const f = (value: string | null, source: 'places' | 'website' | 'manual' | null) => ({
    value,
    source,
  });
  it('respects precedence', () => {
    expect(mergeField(f('m', 'manual'), f('p', 'places'))).toEqual(f('m', 'manual'));
    expect(mergeField(f('w', 'website'), f('p', 'places'))).toEqual(f('w', 'website'));
    expect(mergeField(f('p', 'places'), f('w', 'website'))).toEqual(f('w', 'website'));
    expect(mergeField(f('w', 'website'), f('m', 'manual'))).toEqual(f('m', 'manual'));
    expect(mergeField(f('p1', 'places'), f('p2', 'places'))).toEqual(f('p2', 'places'));
    expect(mergeField(f('m1', 'manual'), f('m2', 'manual'))).toEqual(f('m2', 'manual'));
  });
  it('never clears with null and fills empty', () => {
    expect(mergeField(f('m', 'manual'), f(null, 'manual'))).toEqual(f('m', 'manual'));
    expect(mergeField(f(null, null), f('p', 'places'))).toEqual(f('p', 'places'));
  });
});
