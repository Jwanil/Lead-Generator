import { describe, expect, it } from 'vitest';
import { FORBIDDEN_EXPORT_KEYS } from '@leadgen/core/export';
import { writeCsv } from './csv';
import { bundle } from './test-fixtures';

describe('writeCsv', () => {
  const buf = writeCsv(bundle().leads);
  const text = buf.toString('utf8');

  it('starts with the UTF-8 BOM and uses CRLF', () => {
    expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(text.split('\r\n').length).toBeGreaterThan(3);
    expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('quotes commas, quotes and newlines with doubled quotes', () => {
    expect(text).toContain('"Austin, ""plumbers"""');
    const t = writeCsv({
      name: 'x',
      columns: [{ key: 'a', header: 'A' }],
      rows: [['a\nb']],
    } as never).toString('utf8');
    expect(t).toContain('"a\nb"');
  });

  it('keeps Devanagari and rupee text intact (Excel-safe)', () => {
    expect(text).toContain('स्माइल डेंटल क्लिनिक');
    const t = writeCsv({
      name: 'x',
      columns: [{ key: 'a', header: 'A' }],
      rows: [['₹1,50,000']],
    } as never).toString('utf8');
    expect(t).toContain('"₹1,50,000"');
  });

  it('guards formula injection with a leading apostrophe', () => {
    expect(text).toContain("'=SUM(A1)");
    const t = writeCsv({
      name: 'x',
      columns: [{ key: 'a', header: 'A' }],
      rows: [['+1'], ['-2'], ['@x'], ['=1']],
    } as never).toString('utf8');
    expect(t).toContain("\r\n'+1\r\n'-2\r\n'@x\r\n'=1");
  });

  it('blanks a places name, keeps the Maps link, and has no forbidden keys', () => {
    expect(text).not.toContain('Places Name Hidden');
    expect(text).toContain('place_id:FAKE_IN_002');
    for (const k of FORBIDDEN_EXPORT_KEYS)
      expect(text.toLowerCase()).not.toContain(k.toLowerCase());
  });
});
