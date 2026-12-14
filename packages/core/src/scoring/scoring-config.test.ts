import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORING_CONFIG, scoringConfigSchema } from './index';

// Task 2 ships scoringConfigSchema and the default config; Task 5's scoring.test.ts covers the rest.
describe('scoringConfigSchema', () => {
  it('accepts DEFAULT_SCORING_CONFIG', () => {
    expect(scoringConfigSchema.parse(DEFAULT_SCORING_CONFIG)).toEqual(DEFAULT_SCORING_CONFIG);
  });

  it('rejects unknown keys, a missing service value and a bad pattern', () => {
    expect(() => scoringConfigSchema.parse({ ...DEFAULT_SCORING_CONFIG, extra: 1 })).toThrow();
    const noWebsite: Partial<typeof DEFAULT_SCORING_CONFIG.serviceValue> = {
      ...DEFAULT_SCORING_CONFIG.serviceValue,
    };
    delete noWebsite.website;
    expect(() =>
      scoringConfigSchema.parse({ ...DEFAULT_SCORING_CONFIG, serviceValue: noWebsite }),
    ).toThrow();
    expect(() =>
      scoringConfigSchema.parse({
        ...DEFAULT_SCORING_CONFIG,
        countries: {
          ...DEFAULT_SCORING_CONFIG.countries,
          US: { ...DEFAULT_SCORING_CONFIG.countries.US!, chainNamePatterns: ['('] },
        },
      }),
    ).toThrow();
  });

  it('requires a default country entry', () => {
    const rest: Partial<typeof DEFAULT_SCORING_CONFIG.countries> = {
      ...DEFAULT_SCORING_CONFIG.countries,
    };
    delete rest.default;
    expect(() =>
      scoringConfigSchema.parse({ ...DEFAULT_SCORING_CONFIG, countries: rest }),
    ).toThrow();
  });
});
