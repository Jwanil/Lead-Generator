import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { StageTransitionError } from '@leadgen/core/stages';
import { activity, lead } from '../schema';
import { createTestDb, insertCompanyLead, resetData } from '../testing';
import { applyStageEvent } from './stages';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

describe.each(['IN', 'US'] as const)('applyStageEvent (%s)', (preset) => {
  it('updates the lead and writes stage.changed', async () => {
    const { lead: l } = await insertCompanyLead(db, preset);
    const r = await applyStageEvent(db, { leadId: l.id, event: 'qualify', actor: 'system' });
    expect(r).toEqual({ changed: true, from: 'new', to: 'qualified' });
    const [row] = await db.select().from(lead).where(eq(lead.id, l.id));
    expect(row!.stage).toBe('qualified');
    expect(row!.stageChangedAt).not.toBeNull();
    const acts = await db.select().from(activity).where(eq(activity.leadId, l.id));
    expect(acts).toHaveLength(1);
    expect(acts[0]!.type).toBe('stage.changed');
    expect(acts[0]!.payload).toEqual({ from: 'new', to: 'qualified', event: 'qualify' });
  });

  it('sets lost_reason and disqualified_reason', async () => {
    const a = await insertCompanyLead(db, preset, { lead: { stage: 'contacted' } });
    await applyStageEvent(db, {
      leadId: a.lead.id,
      event: 'not_interested',
      actor: 'user',
      reason: 'too busy',
    });
    const b = await insertCompanyLead(db, preset);
    await applyStageEvent(db, {
      leadId: b.lead.id,
      event: 'disqualify',
      actor: 'system',
      reason: 'chain',
    });
    const [ra] = await db.select().from(lead).where(eq(lead.id, a.lead.id));
    const [rb] = await db.select().from(lead).where(eq(lead.id, b.lead.id));
    expect(ra!.lostReason).toBe('too busy');
    expect(rb!.disqualifiedReason).toBe('chain');
  });

  it('does nothing when the event does not apply; strict throws', async () => {
    const { lead: l } = await insertCompanyLead(db, preset);
    const r = await applyStageEvent(db, {
      leadId: l.id,
      event: 'first_touch_sent',
      actor: 'system',
    });
    expect(r).toEqual({ changed: false, from: 'new', to: 'new' });
    expect(await db.select().from(activity).where(eq(activity.leadId, l.id))).toHaveLength(0);
    await expect(
      applyStageEvent(db, {
        leadId: l.id,
        event: 'first_touch_sent',
        actor: 'system',
        strict: true,
      }),
    ).rejects.toBeInstanceOf(StageTransitionError);
  });

  it('concurrent first_touch_sent changes once', async () => {
    const { lead: l } = await insertCompanyLead(db, preset, {
      lead: { stage: 'approved_to_contact' },
    });
    const args = { leadId: l.id, event: 'first_touch_sent', actor: 'system' } as const;
    const rs = await Promise.all([applyStageEvent(db, args), applyStageEvent(db, args)]);
    expect(rs.filter((r) => r.changed)).toHaveLength(1);
    expect(await db.select().from(activity).where(eq(activity.leadId, l.id))).toHaveLength(1);
  });
});
