import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appSetting } from '../schema';
import { createTestDb } from '../test-helpers';
import { insertCompanyLead, insertMailbox, insertMessage, insertUser, resetData } from '../testing';
import { killSwitchStatus, listUsers, mailboxStatus, openLeadIds } from './settings-admin';
import { setKillSwitch } from './settings';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

describe('settings-admin repo', () => {
  it('lists users with their roles', async () => {
    const a = await insertUser(db, 'admin');
    const r = await insertUser(db, 'reviewer');
    const rows = await listUsers(db);
    expect(rows.map((u) => [u.id, u.role]).sort()).toEqual(
      [
        [a.id, 'admin'],
        [r.id, 'reviewer'],
      ].sort(),
    );
  });

  it('openLeadIds excludes won, lost and disqualified leads (IN and US)', async () => {
    const open: string[] = [];
    for (const preset of ['IN', 'US'] as const) {
      open.push((await insertCompanyLead(db, preset, { lead: { stage: 'qualified' } })).lead.id);
      for (const stage of ['won', 'lost', 'disqualified'] as const) {
        await insertCompanyLead(db, preset, { lead: { stage } });
      }
    }
    expect((await openLeadIds(db)).sort()).toEqual(open.sort());
  });

  it('mailboxStatus lists each mailbox with sent-today counts', async () => {
    const now = new Date();
    const polled = new Date(now.getTime() - 60_000);
    await insertMailbox(db, { id: 'box-in', country: 'IN', lastPolledAt: polled });
    await insertMailbox(db, {
      id: 'box-us',
      country: 'US',
      paused: true,
      pausedReason: 'bounce rate',
    });
    const { lead } = await insertCompanyLead(db, 'IN', { campaign: true });
    await insertMessage(db, {
      leadId: lead.id,
      direction: 'out',
      mailboxId: 'box-in',
      sentAt: now,
    });
    await insertMessage(db, {
      leadId: lead.id,
      direction: 'in',
      mailboxId: 'box-in',
      sentAt: now,
    });
    const rows = await mailboxStatus(db, now);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId['box-in']).toMatchObject({
      country: 'IN',
      provider: 'fake',
      paused: false,
      sentToday: 1,
      dailyNewContactCap: 30,
    });
    expect(byId['box-in']!.lastPolledAt?.getTime()).toBe(polled.getTime());
    expect(byId['box-us']).toMatchObject({
      paused: true,
      pausedReason: 'bounce rate',
      sentToday: 0,
    });
  });

  it('killSwitchStatus is fail closed: missing and invalid rows count as engaged', async () => {
    const u = await insertUser(db, 'admin');
    await db.delete(appSetting).where(eq(appSetting.key, 'kill_switch'));
    expect(await killSwitchStatus(db)).toEqual({ engaged: true, state: 'missing' });
    await db.insert(appSetting).values({ key: 'kill_switch', value: { engaged: 'no' } });
    expect(await killSwitchStatus(db)).toEqual({ engaged: true, state: 'invalid' });
    await setKillSwitch(db, false, u.id);
    expect(await killSwitchStatus(db)).toEqual({ engaged: false, state: 'off' });
    await setKillSwitch(db, true, u.id);
    expect(await killSwitchStatus(db)).toEqual({ engaged: true, state: 'on' });
  });
});
