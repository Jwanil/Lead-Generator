import 'server-only';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { auth } from '@/auth';
import {
  applyCrmPreset,
  exportFileName,
  prepareExport,
  type ExportRequest,
  type SafeTable,
} from '@leadgen/core/export';
import { exportSourceRows, insertExportLog } from '@leadgen/db/repo/export-rows';
import { resolveDataDir } from '@leadgen/integrations';
import {
  writeCsv,
  writeHtml,
  writeJson,
  writePdf,
  writeXlsx,
  zipEncrypted,
} from '@leadgen/integrations/export-writers';
import { messages } from '@/i18n/messages';
import { exportRequestSchema } from '@/components/export/schema';
import { downloadResponse } from '@/components/export/download';
import { getDb, getIntegrations } from '@/server/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STAFF = new Set(['admin', 'reviewer', 'sales']);

const json = (status: number, body: unknown) => Response.json(body, { status });

/** Writes the requested format. Writers only ever see SafeTable / SafeExportBundle. */
async function render(
  req: ExportRequest,
  rows: Awaited<ReturnType<typeof exportSourceRows>>,
  now: Date,
): Promise<{ ext: string; data: Buffer; rowCount: number; leadsTable: SafeTable }> {
  const bundle = prepareExport(rows, req, { now });
  const strings = messages.Export.report;
  const base = { rowCount: bundle.rowCount, leadsTable: bundle.leads };
  switch (req.format) {
    case 'csv':
      return { ext: 'csv', data: writeCsv(bundle.leads), ...base };
    case 'crm_preset': {
      const table = applyCrmPreset(bundle, req.crmPreset!);
      return { ext: 'csv', data: writeCsv(table), ...base, leadsTable: table };
    }
    case 'json':
      return { ext: 'json', data: Buffer.from(writeJson(bundle), 'utf8'), ...base };
    case 'xlsx':
      return { ext: 'xlsx', data: await writeXlsx(bundle), ...base };
    case 'html':
      return { ext: 'html', data: Buffer.from(writeHtml(bundle, strings), 'utf8'), ...base };
    case 'pdf':
      return { ext: 'pdf', data: await writePdf(bundle, strings), ...base };
    case 'gsheets':
      return { ext: 'csv', data: Buffer.alloc(0), ...base };
  }
}

export async function POST(request: Request): Promise<Response> {
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  if (!user?.id) return json(401, { error: 'unauthorized' });
  if (!STAFF.has(user.role ?? '')) return json(403, { error: 'forbidden' });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'invalid_json' });
  }
  const parsed = exportRequestSchema.safeParse(body);
  if (!parsed.success) return json(400, { error: 'invalid_request' });
  const req: ExportRequest = parsed.data;
  if (req.format === 'crm_preset' && !req.crmPreset) return json(400, { error: 'crm_preset' });
  if (req.page === 'lead' && !req.leadId) return json(400, { error: 'lead_id' });
  if (req.page === 'campaign' && !req.campaignId) return json(400, { error: 'campaign_id' });

  const sheets = req.format === 'gsheets' ? getIntegrations().sheets : null;
  if (req.format === 'gsheets' && !sheets) return json(400, { error: 'gsheets_disabled' });

  const db = getDb();
  const now = new Date();
  // prepareExport applies neither filters nor sort: exportSourceRows does both.
  const rows = await exportSourceRows(db, {
    page: req.page,
    filters: req.filters,
    sort: req.sort,
    leadId: req.leadId,
    campaignId: req.campaignId,
  });
  const out = await render(req, rows, now);

  const log = {
    userId: user.id,
    format: req.format,
    page: req.page,
    filters: req.filters,
    columns: req.columns,
    rowCount: out.rowCount,
    crmPreset: req.crmPreset ?? null,
  };

  if (req.format === 'gsheets') {
    const spreadsheetId = process.env.GSHEETS_SPREADSHEET_ID ?? '';
    await sheets!.replaceValues(spreadsheetId, 'Leads', [
      out.leadsTable.columns.map((c) => c.header),
      ...out.leadsTable.rows,
    ]);
    const exportLogId = await insertExportLog(db, {
      ...log,
      fileName: exportFileName(req.page, req.format, now, 'gsheet'),
      filePath: null,
      encrypted: false,
    });
    return json(200, { ok: true, exportLogId });
  }

  let ext = out.ext;
  let data = out.data;
  const encrypted = Boolean(req.password);
  if (req.password) {
    const inner = exportFileName(req.page, req.format, now, out.ext);
    data = await zipEncrypted([{ name: inner, data }], req.password);
    ext = 'zip';
  }
  const fileName = exportFileName(req.page, req.format, now, ext);
  const dir = join(resolveDataDir(), 'exports');
  await mkdir(dir, { recursive: true });
  const filePath = join(dir, fileName);
  await writeFile(filePath, data);
  await insertExportLog(db, { ...log, fileName, filePath, encrypted });
  return downloadResponse(data, fileName);
}
