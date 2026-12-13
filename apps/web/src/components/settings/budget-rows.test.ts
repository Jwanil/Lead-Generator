import { describe, expect, it } from 'vitest';
import { API_PROVIDERS } from '@leadgen/core/usage';
import { draftToBudgets, initialDraft } from './budget-rows';

describe('budget rows', () => {
  it('lists every known provider on a fresh install, all blank (no limit)', () => {
    const draft = initialDraft({}, []);
    for (const p of API_PROVIDERS)
      expect(draft[p]).toEqual({ dailyUnits: '', monthlyUnits: '', monthlyUsd: '' });
    expect(draft['google_places:details']).toBeDefined();
  });

  it('keeps stored values and adds keys seen only in usage', () => {
    const draft = initialDraft({ brave: { dailyUnits: 5, monthlyUnits: null, monthlyUsd: 2 } }, [
      { provider: 'slack', endpoint: 'post' },
    ]);
    expect(draft.brave).toEqual({ dailyUnits: '5', monthlyUnits: '', monthlyUsd: '2' });
    expect(draft['slack:post']).toBeDefined();
  });

  it('setting one budget on a blank row saves only that row', () => {
    const draft = initialDraft({}, []);
    draft.gmail!.dailyUnits = '30';
    expect(draftToBudgets(draft)).toEqual({
      gmail: { dailyUnits: 30, monthlyUnits: null, monthlyUsd: null },
    });
  });

  it('clearing every box on a row removes its limit', () => {
    const draft = initialDraft(
      { brave: { dailyUnits: 5, monthlyUnits: null, monthlyUsd: null } },
      [],
    );
    draft.brave!.dailyUnits = '';
    expect(draftToBudgets(draft)).toEqual({});
  });
});
