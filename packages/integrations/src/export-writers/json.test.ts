import { describe, expect, it } from 'vitest';
import { FORBIDDEN_EXPORT_KEYS } from '@leadgen/core/export';
import { writeJson } from './json';
import { bundle } from './test-fixtures';

describe('writeJson', () => {
  it('has the documented top-level keys and no forbidden keys', () => {
    const s = writeJson(bundle());
    const o = JSON.parse(s);
    expect(Object.keys(o).sort()).toEqual(
      ['activity', 'columns', 'filters', 'generatedAt', 'leads', 'needs', 'summary'].sort(),
    );
    expect(o.generatedAt).toBe('2026-12-13T10:20:30.000Z');
    expect(o.leads).toHaveLength(3);
    expect(o.leads[0].grade).toBeDefined();
    for (const k of FORBIDDEN_EXPORT_KEYS) expect(s).not.toContain(`"${k}"`);
  });
});
