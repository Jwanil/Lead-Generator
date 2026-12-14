import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  insertUser,
  resetData,
  type Preset,
} from '../testing';
import { activity, audit, company, consent, meeting, needSignal, scoreEvent } from '../schema';
import { addSuppression } from './suppression';
import { confirmCompanyDetails, getLeadDetail } from './lead-detail';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

describe.each<Preset>(['IN', 'US'])('getLeadDetail (%s)', (preset) => {
  it('returns every section', async () => {
    const user = await insertUser(db, 'admin');
    const { company: co, lead: l } = await insertCompanyLead(db, preset, {
      company: { socialLinks: ['https://social.example/a'] },
      lead: { grade: 'A', fitScore: 70, conversionScore: 80, needsStatus: 'found' },
    });
    await db.insert(audit).values({
      companyId: co.id,
      url: co.websiteUrl!,
      screenshotKey: `screenshots/${co.id}/20261214.png`,
      status: 'ok',
      raw: { summary: { status: 'ok', https: true } },
    });
    await db.insert(needSignal).values({
      leadId: l.id,
      service: 'website',
      evidence: 'No website found',
      confidence: 0.9,
      source: 'rule',
    });
    await db.insert(scoreEvent).values([
      {
        leadId: l.id,
        fit: 50,
        conversion: 60,
        grade: 'B',
        trigger: 'needs_analyzed',
        at: new Date('2026-12-01T00:00:00Z'),
      },
      {
        leadId: l.id,
        fit: 70,
        conversion: 80,
        grade: 'A',
        trigger: 'reply',
        at: new Date('2026-12-02T00:00:00Z'),
      },
    ]);
    const c = await insertContact(db, { companyId: co.id });
    await insertDraft(db, { leadId: l.id });
    await insertMessage(db, { leadId: l.id, direction: 'out', contactId: c.id });
    await insertMessage(db, {
      leadId: l.id,
      direction: 'in',
      contactId: c.id,
      classification: { intent: 'interested' },
    });
    await db.insert(consent).values({
      leadId: l.id,
      channel: 'whatsapp',
      phoneE164: co.phoneE164,
      recordedBy: user.id,
    });
    await db.insert(meeting).values({ leadId: l.id, startsAt: new Date(), source: 'manual' });
    await db
      .insert(activity)
      .values({ leadId: l.id, actor: 'user', type: 'note', payload: { text: 'hi' } });

    const d = await getLeadDetail(db, l.id);
    expect(d).not.toBeNull();
    expect(d!.lead).toMatchObject({ id: l.id, grade: 'A', fit: 70, conversion: 80 });
    expect(d!.company).toMatchObject({
      id: co.id,
      country: preset,
      timezone: co.timezone,
      socialLinks: ['https://social.example/a'],
      phoneVisible: true,
      phoneE164: co.phoneE164,
    });
    expect(d!.audit?.screenshotKey).toBe(`screenshots/${co.id}/20261214.png`);
    expect(d!.needs).toHaveLength(1);
    expect(d!.scoreHistory.map((s) => s.grade)).toEqual(['B', 'A']);
    expect(d!.thread.map((m) => m.direction)).toEqual(['out', 'in']);
    expect(d!.thread[1]!.classification).toMatchObject({ intent: 'interested' });
    expect(d!.timeline).toHaveLength(1);
    expect(d!.contacts).toHaveLength(1);
    expect(d!.drafts).toHaveLength(1);
    expect(d!.consents).toHaveLength(1);
    expect(d!.meetings).toHaveLength(1);
  });

  it('hides the phone until an inbound reply or a consent row exists', async () => {
    const { lead: l, company: co } = await insertCompanyLead(db, preset);
    const hidden = await getLeadDetail(db, l.id);
    expect(hidden!.company.phoneVisible).toBe(false);
    expect(hidden!.company.phoneE164).toBeNull();
    await insertMessage(db, { leadId: l.id, direction: 'out' });
    expect((await getLeadDetail(db, l.id))!.company.phoneVisible).toBe(false);
    await insertMessage(db, { leadId: l.id, direction: 'in' });
    const shown = await getLeadDetail(db, l.id);
    expect(shown!.company.phoneVisible).toBe(true);
    expect(shown!.company.phoneE164).toBe(co.phoneE164);
  });

  it('flags suppressed contacts and returns null for an unknown lead', async () => {
    const { lead: l, company: co } = await insertCompanyLead(db, preset);
    const c = await insertContact(db, { companyId: co.id });
    await addSuppression(db, { email: c.email, reason: 'unsubscribed' });
    expect((await getLeadDetail(db, l.id))!.contacts[0]!.suppressed).toBe(true);
    expect(await getLeadDetail(db, '00000000-0000-4000-8000-000000000000')).toBeNull();
  });
});

describe('confirmCompanyDetails', () => {
  it('sets the manual sources, the confirmer and an activity row', async () => {
    const user = await insertUser(db, 'sales');
    const { lead: l, company: co } = await insertCompanyLead(db, 'IN');
    await confirmCompanyDetails(db, {
      leadId: l.id,
      name: 'Checked Dental',
      phoneE164: '+919800000001',
      addressText: '1 Checked Road',
      userId: user.id,
    });
    const [row] = await db.select().from(company).where(eq(company.id, co.id));
    expect(row).toMatchObject({
      name: 'Checked Dental',
      nameSource: 'manual',
      phoneE164: '+919800000001',
      phoneSource: 'manual',
      addressText: '1 Checked Road',
      addressSource: 'manual',
      confirmedBy: user.id,
    });
    expect(row!.confirmedAt).toBeInstanceOf(Date);
    const acts = await db.select().from(activity).where(eq(activity.leadId, l.id));
    expect(acts.map((a) => a.type)).toEqual(['details.confirmed']);
  });

  describe.each<Preset>(['IN', 'US'])('only changed fields (%s)', (preset) => {
    it('leaves a phone that is not passed untouched and marks only changed fields manual', async () => {
      const user = await insertUser(db, 'sales');
      const { lead: l, company: co } = await insertCompanyLead(db, preset);
      const [before] = await db.select().from(company).where(eq(company.id, co.id));
      expect(before!.phoneE164).not.toBeNull();
      await confirmCompanyDetails(db, {
        leadId: l.id,
        name: 'Renamed Co',
        addressText: before!.addressText,
        userId: user.id,
      });
      const [row] = await db.select().from(company).where(eq(company.id, co.id));
      expect(row!.phoneE164).toBe(before!.phoneE164);
      expect(row!.phoneSource).toBe(before!.phoneSource);
      expect(row!.addressSource).toBe(before!.addressSource);
      expect(row!.addressText).toBe(before!.addressText);
      expect(row).toMatchObject({ name: 'Renamed Co', nameSource: 'manual', confirmedBy: user.id });
    });

    it('does not mark unchanged values manual', async () => {
      const user = await insertUser(db, 'sales');
      const { lead: l, company: co } = await insertCompanyLead(db, preset);
      const [before] = await db.select().from(company).where(eq(company.id, co.id));
      await confirmCompanyDetails(db, {
        leadId: l.id,
        name: before!.name,
        phoneE164: before!.phoneE164,
        addressText: before!.addressText,
        userId: user.id,
      });
      const [row] = await db.select().from(company).where(eq(company.id, co.id));
      expect(row).toMatchObject({
        nameSource: before!.nameSource,
        phoneSource: before!.phoneSource,
        addressSource: before!.addressSource,
      });
      expect(row!.confirmedBy).toBe(user.id);
    });
  });
});
