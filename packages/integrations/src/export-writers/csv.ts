import type { SafeTable } from '@leadgen/core/export';

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** Prefix a cell that a spreadsheet would read as a formula (CSV injection). */
export function guardFormula(s: string): string {
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

function cell(v: string | number | null): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? String(v) : guardFormula(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** UTF-8 BOM, CRLF, RFC 4180 quoting, formula guard */
export function writeCsv(t: SafeTable): Buffer {
  const lines = [t.columns.map((c) => cell(c.header)), ...t.rows.map((r) => r.map(cell))];
  return Buffer.concat([
    BOM,
    Buffer.from(lines.map((l) => l.join(',')).join('\r\n') + '\r\n', 'utf8'),
  ]);
}
