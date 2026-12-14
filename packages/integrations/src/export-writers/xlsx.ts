import ExcelJS from 'exceljs';
import type { SafeExportBundle, SafeTable } from '@leadgen/core/export';
import { guardFormula } from './csv';

/** Same colours as GradeBadge in @leadgen/ui (green-600, lime-500, yellow-400, orange-500, red-600). */
const GRADE_FILL: Record<string, { bg: string; fg: string }> = {
  A: { bg: 'FF16A34A', fg: 'FFFFFFFF' },
  B: { bg: 'FF84CC16', fg: 'FF0F172A' },
  C: { bg: 'FFFACC15', fg: 'FF0F172A' },
  D: { bg: 'FFF97316', fg: 'FF0F172A' },
  F: { bg: 'FFDC2626', fg: 'FFFFFFFF' },
};

function addTable(wb: ExcelJS.Workbook, t: SafeTable, gradeCol: number): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(t.name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow(t.columns.map((c) => c.header));
  ws.getRow(1).font = { bold: true };
  for (const r of t.rows) ws.addRow(r.map((v) => (typeof v === 'string' ? guardFormula(v) : v)));
  t.columns.forEach((c, i) => {
    ws.getColumn(i + 1).width = Math.min(
      60,
      Math.max(c.header.length, ...t.rows.map((r) => String(r[i] ?? '').length)) + 2,
    );
  });
  if (t.columns.length) {
    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: t.columns.length },
    };
  }
  if (gradeCol >= 0) {
    for (let r = 2; r <= t.rows.length + 1; r++) {
      const c = ws.getRow(r).getCell(gradeCol + 1);
      const f = GRADE_FILL[String(c.value)];
      if (f) {
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: f.bg } };
        c.font = { bold: true, color: { argb: f.fg } };
        c.alignment = { horizontal: 'center' };
      }
    }
  }
  return ws;
}

/** ExcelJS: Summary, Leads, Needs, Activity */
export async function writeXlsx(b: SafeExportBundle): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const s = wb.addWorksheet('Summary');
  s.addRow(['Generated at', b.generatedAt.toISOString()]);
  s.addRow(['Rows', b.rowCount]);
  s.addRow([]);
  for (const [g, n] of Object.entries(b.summary.byGrade)) s.addRow([`Grade ${g}`, n]);
  s.addRow([]);
  for (const [st, n] of Object.entries(b.summary.byStage)) s.addRow([`Stage ${st}`, n]);
  s.addRow([]);
  for (const [c, n] of Object.entries(b.summary.byCountry)) s.addRow([`Country ${c}`, n]);
  s.getColumn(1).width = 28;
  addTable(
    wb,
    b.leads,
    b.leads.columns.findIndex((c) => c.key === 'grade'),
  );
  addTable(wb, b.needs, -1);
  addTable(wb, b.activity, -1);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
