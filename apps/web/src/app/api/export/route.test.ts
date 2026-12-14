import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { DEFAULT_EXPORT_COLUMNS } from '@leadgen/core/export';
import { exportLog } from '@leadgen/db';
import { addSuppression } from '@leadgen/db/repo/suppression';
import {
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertUser,
  resetData,
} from '@leadgen/db/testing';
import type { SheetsClient } from '@leadgen/integrations/sheets';

const state = vi.hoisted(() => ({
  session: null as unknown,
  sheets: null as unknown,
  db: null as unknown,
}));
vi.mock('@/auth', () => ({ auth: async () => state.session }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/runtime', () => ({
  getDb: () => state.db,
  getIntegrations: () => ({ sheets: state.sheets }),
}));

import { POST } from './route';
import { GET } from './[id]/route';

const { db, pool } = createTestDb('leadgen_web_test');
state.db = db;
afterAll(() => pool.end());

const dataDir = mkdtempSync(join(tmpdir(), 'leadgen-export-'));
const SORT = { key: 'conversion', dir: 'desc' };
let userId: string;

async function login(role: 'admin' | 'reviewer' | 'sales' | 'viewer' = 'sales') {
  const u = await insertUser(db, role);
  userId = u.id;
  state.session = { user: { id: u.id, email: u.email, role } };
}

beforeEach(async () => {
  await resetData(db);
  process.env.DATA_DIR = dataDir;
  process.env.GSHEETS_SPREADSHEET_ID = 'sheet-1';
  state.sheets = null;
  await login();
});

const post = (body: unknown) =>
  POST(
    new Request('http://127.0.0.1/api/export', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
  );
const base = {
  page: 'leads',
  format: 'csv',
  filters: { country: ['IN'] },
  sort: SORT,
  columns: DEFAULT_EXPORT_COLUMNS,
};

async function seed() {
  const ok = await insertCompanyLead(db, 'IN', {
    company: { name: 'स्माइल डेंटल क्लिनिक', nameSource: 'manual' },
    lead: { grade: 'A', conversionScore: 90 },
  });
  const gone = await insertCompanyLead(db, 'IN', {
    company: { name: 'Suppressed Dental', nameSource: 'manual' },
    lead: { grade: 'B', conversionScore: 50 },
  });
  const places = await insertCompanyLead(db, 'IN', {
    lead: { grade: 'C', conversionScore: 20 },
  });
  await insertContact(db, { companyId: ok.company.id, email: 'info@ok-dental.example' });
  await insertContact(db, { companyId: gone.company.id, email: 'info@gone-dental.example' });
  await addSuppression(db, { email: 'info@gone-dental.example', reason: 'manual' });
  await insertCompanyLead(db, 'US', { company: { name: 'US Plumbing', nameSource: 'manual' } });
  return { ok, gone, places };
}

describe('POST /api/export', () => {
  it('exports a CSV: filtered, suppression removed, places name blank, logged and saved', async () => {
    const { places } = await seed();
    const res = await post(base);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="leadgen-leads-\d{8}-\d{6}\.csv"$/,
    );
    const buf = Buffer.from(await res.arrayBuffer());
    expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = buf.toString('utf8');
    expect(text).toContain('स्माइल डेंटल क्लिनिक');
    expect(text).not.toContain('Suppressed Dental');
    expect(text).not.toContain('US Plumbing');
    expect(text).not.toContain(places.company.name);
    expect(text).toContain(`place_id:${places.company.placeId}`);

    const [log] = await db.select().from(exportLog);
    expect(log).toMatchObject({
      userId,
      format: 'csv',
      page: 'leads',
      filters: { country: ['IN'] },
      columns: [...DEFAULT_EXPORT_COLUMNS],
      rowCount: 2,
      encrypted: false,
    });
    expect(log!.filePath!.startsWith(join(dataDir, 'exports'))).toBe(true);
    expect(existsSync(log!.filePath!)).toBe(true);
    expect(res.headers.get('content-disposition')).toContain(log!.fileName!);
  });

  it('exports US rows too', async () => {
    await seed();
    const res = await post({ ...base, filters: { country: ['US'] } });
    expect(await res.text()).toContain('US Plumbing');
  });

  it('writes the HubSpot headers for the crm_preset format', async () => {
    await seed();
    const res = await post({ ...base, format: 'crm_preset', crmPreset: 'hubspot' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Company name,Company Domain Name,Phone Number');
  });

  it('400s a crm_preset without a preset', async () => {
    expect((await post({ ...base, format: 'crm_preset' })).status).toBe(400);
  });

  it('returns an encrypted zip when a password is given', async () => {
    await seed();
    const res = await post({ ...base, password: 'correct horse' });
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toMatch(/\.zip"$/);
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.readUInt32LE(0)).toBe(0x04034b50);
    const [log] = await db.select().from(exportLog);
    expect(log!.encrypted).toBe(true);
  });

  it.each(['xlsx', 'json', 'html'] as const)('exports %s', async (format) => {
    await seed();
    const res = await post({ ...base, format });
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(100);
  });

  it('400s gsheets when Sheets is not enabled; pushes the Leads table when it is', async () => {
    await seed();
    expect((await post({ ...base, format: 'gsheets' })).status).toBe(400);
    const calls: unknown[][] = [];
    state.sheets = {
      replaceValues: async (...a: unknown[]) => void calls.push(a),
    } satisfies SheetsClient;
    const res = await post({ ...base, format: 'gsheets' });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; exportLogId: string };
    expect(json.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe('sheet-1');
    expect(calls[0]![1]).toBe('Leads');
    const rows = calls[0]![2] as unknown[][];
    expect(rows[0]![0]).toBe('Grade');
    expect(rows).toHaveLength(3);
    const [log] = await db.select().from(exportLog).where(eq(exportLog.id, json.exportLogId));
    expect(log).toMatchObject({ format: 'gsheets', filePath: null });
  });

  it('403s a viewer and 401s anonymous; 400s unknown columns', async () => {
    await login('viewer');
    expect((await post(base)).status).toBe(403);
    state.session = null;
    expect((await post(base)).status).toBe(401);
    await login('sales');
    expect((await post({ ...base, columns: ['rating'] })).status).toBe(400);
    expect((await post({ ...base, columns: ['reviews'] })).status).toBe(400);
  });
});

describe('GET /api/export/[id]', () => {
  const get = (id: string) =>
    GET(new Request('http://127.0.0.1/api/export/x'), { params: Promise.resolve({ id }) });

  it('re-downloads for the owner, 410 after deletion, 404 for others', async () => {
    await seed();
    await post(base);
    const [log] = await db.select().from(exportLog);
    const res = await get(log!.id);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(readFileSync(log!.filePath!));

    await login('sales');
    expect((await get(log!.id)).status).toBe(404);

    await db.update(exportLog).set({ deletedAt: new Date() }).where(eq(exportLog.id, log!.id));
    state.session = { user: { id: userId, email: 'x@example.com', role: 'sales' } };
    await db.update(exportLog).set({ userId }).where(eq(exportLog.id, log!.id));
    expect((await get(log!.id)).status).toBe(410);
  });

  it('410s an export older than 30 days and 404s a bad id', async () => {
    await seed();
    await post(base);
    const [log] = await db.select().from(exportLog);
    await db
      .update(exportLog)
      .set({ at: new Date(Date.now() - 31 * 86_400_000) })
      .where(eq(exportLog.id, log!.id));
    expect((await get(log!.id)).status).toBe(410);
    expect((await get('not-a-uuid')).status).toBe(404);
  });
});
