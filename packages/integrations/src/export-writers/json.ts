import type { SafeExportBundle, SafeTable } from '@leadgen/core/export';

function objects(t: SafeTable): Record<string, string | number | null>[] {
  return t.rows.map((row) => Object.fromEntries(t.columns.map((c, i) => [c.key, row[i] ?? null])));
}

/** { generatedAt, filters, columns, leads, needs, activity, summary } */
export function writeJson(b: SafeExportBundle): string {
  return JSON.stringify(
    {
      generatedAt: b.generatedAt.toISOString(),
      filters: b.filters,
      columns: b.columns,
      leads: objects(b.leads),
      needs: objects(b.needs),
      activity: objects(b.activity),
      summary: b.summary,
    },
    null,
    2,
  );
}
