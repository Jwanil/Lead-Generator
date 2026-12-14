import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SCORING_CONFIG } from '@leadgen/core/scoring';
import {
  createTestDb,
  insertCompanyLead,
  insertMailbox,
  resetData,
  TEST_COMPANY_ENV,
} from '@leadgen/db/testing';
import { getApiBudgets, getKillSwitch } from '@leadgen/db/repo/settings';
import { getActiveScoringConfig } from '@leadgen/db/repo/scoring-config';
import { appSetting } from '@leadgen/db';
import { eq } from 'drizzle-orm';
import { createTestCaller, WEB_TEST_DB } from '../test-utils';

const { db, pool } = createTestDb(WEB_TEST_DB);
afterAll(() => pool.end());
beforeEach(() => resetData(db));
afterEach(() => vi.unstubAllEnvs());

const SECRETS = {
  GOOGLE_MAPS_API_KEY: 'test-secret-maps-key',
  ANTHROPIC_API_KEY: 'test-secret-anthropic-key',
  SLACK_WEBHOOK_URL: 'https://hooks.example/test-secret-webhook',
  GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret-oauth',
  GMAIL_REFRESH_TOKEN_IN: 'test-secret-refresh',
};

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (err) {
    return (err as { code?: string }).code ?? 'OTHER';
  }
}

describe('settings.apiKeyStatus', () => {
  it('names the missing key for a real provider and never leaks secret values', async () => {
    vi.stubEnv('PLACES_PROVIDER', 'google');
    vi.stubEnv('GOOGLE_MAPS_API_KEY', '');
    vi.stubEnv('LLM_PROVIDER', 'claude-api');
    vi.stubEnv('ANTHROPIC_API_KEY', SECRETS.ANTHROPIC_API_KEY);
    vi.stubEnv('NOTIFIER', 'slack');
    vi.stubEnv('SLACK_WEBHOOK_URL', SECRETS.SLACK_WEBHOOK_URL);
    vi.stubEnv('GOOGLE_OAUTH_CLIENT_SECRET', SECRETS.GOOGLE_OAUTH_CLIENT_SECRET);
    vi.stubEnv('GMAIL_REFRESH_TOKEN_IN', SECRETS.GMAIL_REFRESH_TOKEN_IN);
    const { caller } = await createTestCaller({ db });
    const res = await caller.settings.apiKeyStatus();
    expect(res.find((s) => s.area === 'places')).toEqual({
      area: 'places',
      selected: 'google',
      required: ['GOOGLE_MAPS_API_KEY'],
      missing: ['GOOGLE_MAPS_API_KEY'],
    });
    expect(res.find((s) => s.area === 'llm')?.missing).toEqual([]);
    expect(res.find((s) => s.area === 'notify')?.missing).toEqual([]);
    const text = JSON.stringify(res);
    for (const v of Object.values(SECRETS)) expect(text).not.toContain(v);
  });

  it('is admin only', async () => {
    for (const role of ['reviewer', 'sales', 'viewer'] as const) {
      const { caller } = await createTestCaller({ db, role });
      expect(await code(caller.settings.apiKeyStatus())).toBe('FORBIDDEN');
      expect(await code(caller.settings.budgets())).toBe('FORBIDDEN');
      expect(await code(caller.settings.users())).toBe('FORBIDDEN');
      expect(await code(caller.settings.setBudgets({}))).toBe('FORBIDDEN');
      expect(await code(caller.settings.scoringConfigs())).toBe('FORBIDDEN');
      expect(await code(caller.settings.activateScoringConfig({ version: 0 }))).toBe('FORBIDDEN');
      expect(await code(caller.settings.setKillSwitch({ engaged: false }))).toBe('FORBIDDEN');
    }
    const { caller } = await createTestCaller({ db, role: null });
    expect(await code(caller.settings.companyDetails())).toBe('UNAUTHORIZED');
  });
});

describe('settings budgets', () => {
  it('rejects a negative budget and persists a valid one', async () => {
    const { caller } = await createTestCaller({ db });
    const bad = { brave: { dailyUnits: -1, monthlyUnits: null, monthlyUsd: null } };
    expect(await code(caller.settings.setBudgets(bad))).toBe('BAD_REQUEST');
    const good = { brave: { dailyUnits: 10, monthlyUnits: 100, monthlyUsd: null } };
    await caller.settings.setBudgets(good);
    expect(await getApiBudgets(db)).toEqual(good);
    expect(await caller.settings.budgets()).toEqual(good);
  });

  it('usage reports today and month-to-date per provider', async () => {
    const { caller } = await createTestCaller({ db });
    const { apiUsage } = await import('@leadgen/db');
    await db
      .insert(apiUsage)
      .values({ provider: 'brave', endpoint: 'search', units: 3, costUsd: 0.5 });
    const rows = await caller.settings.usage();
    expect(rows).toEqual([
      { provider: 'brave', endpoint: 'search', dayUnits: 3, monthUnits: 3, monthUsd: 0.5 },
    ]);
  });
});

describe('settings scoring config', () => {
  it.each(['IN', 'US'] as const)('save rescoring queues open %s leads only', async (preset) => {
    const { caller, enqueued } = await createTestCaller({ db });
    const open = await insertCompanyLead(db, preset, { lead: { stage: 'qualified' } });
    const fresh = await insertCompanyLead(db, preset, { lead: { stage: 'new' } });
    await insertCompanyLead(db, preset, { lead: { stage: 'won' } });
    await insertCompanyLead(db, preset, { lead: { stage: 'lost' } });
    const config = { ...DEFAULT_SCORING_CONFIG };
    const res = await caller.settings.saveScoringConfig({ config, note: 'first' });
    expect(res.version).toBe(1);
    expect((await getActiveScoringConfig(db)).version).toBe(1);
    const jobs = enqueued.filter((j) => j.queue === 'score');
    expect(jobs.map((j) => j.opts?.jobId).sort()).toEqual(
      [`score.cfg1.${open.lead.id}`, `score.cfg1.${fresh.lead.id}`].sort(),
    );
    expect(jobs.every((j) => (j.data as { trigger: string }).trigger === 'config_changed')).toBe(
      true,
    );
  });

  it('rejects an invalid config with inline issues and a missing note', async () => {
    const { caller } = await createTestCaller({ db });
    expect(await code(caller.settings.saveScoringConfig({ config: { nope: 1 }, note: 'x' }))).toBe(
      'BAD_REQUEST',
    );
    expect(
      await code(caller.settings.saveScoringConfig({ config: DEFAULT_SCORING_CONFIG, note: ' ' })),
    ).toBe('BAD_REQUEST');
    expect(await caller.settings.scoringConfigs()).toEqual({ active: 0, versions: [] });
  });

  it('activating version 0 reverts to the defaults and rescores', async () => {
    const { caller, enqueued } = await createTestCaller({ db });
    const l = await insertCompanyLead(db, 'IN', { lead: { stage: 'qualified' } });
    await caller.settings.saveScoringConfig({ config: DEFAULT_SCORING_CONFIG, note: 'v1' });
    enqueued.length = 0;
    await caller.settings.activateScoringConfig({ version: 0 });
    expect((await getActiveScoringConfig(db)).version).toBe(0);
    expect((await caller.settings.scoringConfigs()).active).toBe(0);
    expect((await caller.settings.scoringConfig({ version: 0 })).config).toEqual(
      DEFAULT_SCORING_CONFIG,
    );
    expect(enqueued.map((j) => j.opts?.jobId)).toEqual([`score.cfg0.${l.lead.id}`]);
  });

  it('activating an unknown version is NOT_FOUND', async () => {
    const { caller } = await createTestCaller({ db });
    expect(await code(caller.settings.activateScoringConfig({ version: 9 }))).toBe('NOT_FOUND');
  });
});

describe('settings company details, mailboxes, users', () => {
  it('lists missing COMPANY_* values', async () => {
    for (const k of Object.keys(TEST_COMPANY_ENV)) vi.stubEnv(k, '');
    vi.stubEnv('COMPANY_LEGAL_NAME', 'Example Outreach LLP');
    const { caller } = await createTestCaller({ db, role: 'viewer' });
    const res = await caller.settings.companyDetails();
    expect(res.details.legalName).toBe('Example Outreach LLP');
    expect(res.missing).toEqual([
      'COMPANY_POSTAL_ADDRESS',
      'GRIEVANCE_CONTACT_EMAIL',
      'PRIVACY_NOTICE_URL',
    ]);
  });

  it('reports none missing when all are set', async () => {
    for (const [k, v] of Object.entries(TEST_COMPANY_ENV)) vi.stubEnv(k, v);
    const { caller } = await createTestCaller({ db });
    expect((await caller.settings.companyDetails()).missing).toEqual([]);
  });

  it('mailboxes are readable by any signed-in role', async () => {
    await insertMailbox(db, { id: 'box-us', country: 'US', paused: true, pausedReason: 'bounces' });
    const { caller } = await createTestCaller({ db, role: 'viewer' });
    const rows = await caller.settings.mailboxes();
    expect(rows.find((m) => m.id === 'box-us')).toMatchObject({
      paused: true,
      pausedReason: 'bounces',
    });
  });

  it('users lists accounts for admins', async () => {
    const { caller } = await createTestCaller({ db });
    const users = await caller.settings.users();
    expect(users.map((u) => u.role)).toEqual(['admin']);
  });
});

describe('settings kill switch', () => {
  it('shows what the gate uses: a missing row is engaged, and one click turns it off', async () => {
    const { caller } = await createTestCaller({ role: 'viewer', db });
    await db.delete(appSetting).where(eq(appSetting.key, 'kill_switch'));
    expect(await getKillSwitch(db)).toBe(false); // the lenient helper says off
    expect(await caller.settings.killSwitch()).toEqual({ engaged: true, state: 'missing' });
    const admin = await createTestCaller({ db });
    await admin.caller.settings.setKillSwitch({ engaged: false });
    expect(await caller.settings.killSwitch()).toEqual({ engaged: false, state: 'off' });
    await admin.caller.settings.setKillSwitch({ engaged: true });
    expect(await caller.settings.killSwitch()).toEqual({ engaged: true, state: 'on' });
  });

  it('turning it off (only off) asks the worker for a send sweep', async () => {
    const admin = await createTestCaller({ db });
    await admin.caller.settings.setKillSwitch({ engaged: true });
    expect(admin.enqueued).toHaveLength(0);
    await admin.caller.settings.setKillSwitch({ engaged: false });
    expect(admin.enqueued).toEqual([
      expect.objectContaining({
        queue: 'maintenance',
        name: 'send-sweep',
        data: { trigger: 'kill_switch_off' },
      }),
    ]);
  });
});
