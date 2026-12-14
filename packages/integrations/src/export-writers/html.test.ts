import { describe, expect, it } from 'vitest';
import { FORBIDDEN_EXPORT_KEYS } from '@leadgen/core/export';
import { writeHtml } from './html';
import { bundle, STRINGS } from './test-fixtures';

describe('writeHtml', () => {
  const html = writeHtml(bundle(), STRINGS);

  it('is self-contained: no external src/href except Maps links', () => {
    expect(html).toContain('<style>');
    expect(html).toContain('<script>');
    expect(html).not.toMatch(/\bsrc\s*=/i);
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!);
    for (const h of hrefs) {
      if (/^https?:/i.test(h)) expect(h).toContain('google.com/maps');
    }
    expect(html).not.toMatch(/<link\b/i);
  });

  it('has search, sortable headers, svg charts and the country table', () => {
    expect(html).toContain('type="search"');
    expect(html).toContain('data-sort=');
    expect(html.match(/<svg/g)!.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('India vs US');
    expect(html).toContain('स्माइल डेंटल क्लिनिक');
  });

  it('escapes html and has no forbidden keys', () => {
    expect(html).not.toContain('Places Name Hidden');
    for (const k of FORBIDDEN_EXPORT_KEYS) expect(html).not.toContain(`"${k}"`);
  });
});
