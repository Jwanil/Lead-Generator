import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from './xlsx';
import { bundle } from './test-fixtures';

async function load() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await writeXlsx(bundle())) as never);
  return wb;
}

describe('writeXlsx', () => {
  it('has the four sheets', async () => {
    const wb = await load();
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Leads', 'Needs', 'Activity']);
  });

  it('freezes the header row, adds an autofilter and colours grades', async () => {
    const ws = (await load()).getWorksheet('Leads')!;
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(ws.autoFilter).toBeTruthy();
    const grade = ws.getRow(2).getCell(1);
    expect(grade.value).toBe('A');
    expect((grade.fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FF16A34A');
  });

  it('summarises by grade, stage and country', async () => {
    const ws = (await load()).getWorksheet('Summary')!;
    const rows: unknown[][] = [];
    ws.eachRow((r) => rows.push((r.values as unknown[]).slice(1)));
    expect(rows).toContainEqual(['Grade A', 1]);
    expect(rows).toContainEqual(['Stage new', 2]);
    expect(rows).toContainEqual(['Country IN', 2]);
    expect(rows).toContainEqual(['Country US', 1]);
  });
});
