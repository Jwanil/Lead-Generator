import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { approvalHash, checkSendable, composeOutbound } from '@leadgen/core/compliance';
import { appSetting, holiday, lead as leadTable, mailbox } from '../schema';
import {
  createTestDb,
  insertCampaign,
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertLead,
  insertMessage,
  insertUser,
  resetData,
  reviewPolicies,
  TEST_COMPANY_DETAILS,
  type Preset,
} from '../testing';
import { companyDetailsFromEnv, loadPolicy, loadSendContext } from './compliance';
import { addSuppression } from './suppression';

const { db, pool } = createTestDb();

beforeEach(async () => {
  await resetData(db);
});
afterAll(async () => {
  await pool.end();
});

/** Monday 2026-12-14, inside both windows: 11:00 IST and 10:00 CST (11:00 in New York). */
const NOW: Record<Preset, Date> = {
  IN: new Date('2026-12-14T05:30:00Z'),
  US: new Date('2026-12-14T16:00:00Z'),
};

const hours = (d: Date, h: number) => new Date(d.getTime() + h * 3600_000);

async function scenario(market: Preset) {
  const admin = await insertUser(db, 'admin');
  const reviewer = await insertUser(db, 'reviewer');
  await reviewPolicies(db, admin.id);
  const { company, lead, campaign } = await insertCompanyLead(db, market, {
    campaign: true,
    lead: { stage: 'approved_to_contact' },
  });
  const contact = await insertContact(db, {
    companyId: company.id,
    email: `info-${randomUUID().slice(0, 8)}@${company.domain}`,
    emailSourceUrl: `https://${company.domain}/contact`,
  });
  const subject = 'A quick idea for your website';
  const body = 'Hello,\n\nWe build simple booking pages.\n\nWould a short call help?';
  const draft = await insertDraft(db, {
    leadId: lead.id,
    contactId: contact.id,
    subject,
    body,
    status: 'approved',
    reviewerUserId: reviewer.id,
    approvedAt: hours(NOW[market], -20),
    approvedHash: approvalHash(subject, body),
  });
  return { admin, reviewer, company, lead, campaign: campaign!, contact, draft };
}

type Scenario = Awaited<ReturnType<typeof scenario>>;

const load = (
  s: Scenario,
  market: Preset,
  o: Partial<Parameters<typeof loadSendContext>[1]> = {},
) =>
  loadSendContext(db, {
    stage: 'send',
    leadId: s.lead.id,
    contactId: s.contact.id,
    draftId: s.draft.id,
    now: NOW[market],
    companyDetails: TEST_COMPANY_DETAILS,
    composed: null,
    ...o,
  });

describe('companyDetailsFromEnv', () => {
  it('reads the four COMPANY_* keys', () => {
    expect(
      companyDetailsFromEnv({
        COMPANY_LEGAL_NAME: 'Example Outreach Services LLP',
        COMPANY_POSTAL_ADDRESS: '1 Example Road',
        GRIEVANCE_CONTACT_EMAIL: 'grievance@example.com',
        PRIVACY_NOTICE_URL: 'https://example.com/privacy',
      }),
    ).toEqual({
      legalName: 'Example Outreach Services LLP',
      postalAddress: '1 Example Road',
      grievanceEmail: 'grievance@example.com',
      privacyNoticeUrl: 'https://example.com/privacy',
    });
  });

  it('missing or blank values are null (so the gate blocks)', () => {
    expect(
      companyDetailsFromEnv({ COMPANY_LEGAL_NAME: '  ', COMPANY_POSTAL_ADDRESS: ' x ' }),
    ).toEqual({
      legalName: null,
      postalAddress: 'x',
      grievanceEmail: null,
      privacyNoticeUrl: null,
    });
  });
});

describe('loadPolicy', () => {
  it('returns the reviewed IN and US policies as views', async () => {
    const admin = await insertUser(db, 'admin');
    await reviewPolicies(db, admin.id);
    const inP = await loadPolicy(db, 'IN');
    expect(inP).toMatchObject({
      country: 'IN',
      tier: 'primary',
      emailAllowed: true,
      requiresConsent: false,
      allowSoleTraders: false,
      footerTemplateKey: 'footer_in_en',
      privacyNoticeUrl: null,
      sendDays: [1, 2, 3, 4, 5, 6],
      sendWindowLocal: '10:00-18:00',
      dailyCap: 30,
      reviewedBy: admin.id,
    });
    expect(inP!.reviewedAt).toBeInstanceOf(Date);
    const usP = await loadPolicy(db, 'us');
    expect(usP).toMatchObject({
      country: 'US',
      sendDays: [1, 2, 3, 4, 5],
      sendWindowLocal: '09:00-17:00',
    });
  });

  it('draft (unreviewed) policies come back unreviewed; unknown countries are null', async () => {
    expect(await loadPolicy(db, 'IN')).toMatchObject({
      emailAllowed: false,
      reviewedAt: null,
      reviewedBy: null,
    });
    expect(await loadPolicy(db, 'DE')).toBeNull();
  });
});

describe.each(['IN', 'US'] as const)('loadSendContext (%s)', (market) => {
  it('assembles a context that passes the gate when everything is in order', async () => {
    const s = await scenario(market);
    const ctx0 = await load(s, market);
    const composed = composeOutbound({
      subject: s.draft.subject,
      body: s.draft.body,
      policy: ctx0.policy!,
      companyDetails: TEST_COMPANY_DETAILS,
      mailbox: ctx0.mailbox!,
      contactEmail: s.contact.email,
      sourceUrl: s.contact.emailSourceUrl,
    });
    const ctx = await load(s, market, { composed });
    expect(ctx).toMatchObject({
      stage: 'send',
      now: NOW[market],
      draft: {
        id: s.draft.id,
        kind: 'first_touch',
        status: 'approved',
        language: 'en',
        reviewerUserId: s.reviewer.id,
        reviewerRole: 'reviewer',
        approvedHash: approvalHash(s.draft.subject, s.draft.body),
      },
      contact: {
        email: s.contact.email,
        status: 'active',
        emailSourceUrl: s.contact.emailSourceUrl,
        consentBasis: 'legitimate_interest',
        mxOk: true,
      },
      company: {
        country: market,
        timezone: market === 'IN' ? 'Asia/Kolkata' : 'America/Chicago',
        domain: s.company.domain,
        soleTrader: null,
      },
      lead: { id: s.lead.id, stage: 'approved_to_contact', otherLeadContacted: false },
      campaign: { status: 'active', dailySendCap: null },
      mailbox: {
        id: market.toLowerCase(),
        country: market,
        paused: false,
        dailyNewContactCap: 30,
        unsubscribeAddress: `unsubscribe-${market.toLowerCase()}@example.com`,
        fromAddress: `outreach-${market.toLowerCase()}@example.com`,
      },
      suppressed: { email: false, domain: false },
      killSwitch: false,
      counts: {
        mailboxNewContactsToday: 0,
        countrySentToday: 0,
        campaignSentToday: 0,
        domainSentLast24h: 0,
      },
      composed,
      companyDetails: TEST_COMPANY_DETAILS,
    });
    expect(checkSendable(ctx)).toEqual({ ok: true });
  });

  it('a draft-stage load without a draft works', async () => {
    const s = await scenario(market);
    const ctx = await load(s, market, { stage: 'draft', draftId: null });
    expect(ctx.draft).toBeNull();
    expect(ctx.stage).toBe('draft');
  });

  it('counts the mailbox new contacts since the mailbox market midnight', async () => {
    const s = await scenario(market);
    const now = NOW[market];
    // IN: Asia/Kolkata midnight = 2026-12-13T18:30Z. US: America/New_York midnight =
    // 2026-12-14T05:00Z (Chicago midnight would be 06:00Z, so 05:30Z tells them apart).
    const after =
      market === 'IN' ? new Date('2026-12-13T18:45:00Z') : new Date('2026-12-14T05:30:00Z');
    const before =
      market === 'IN' ? new Date('2026-12-13T18:15:00Z') : new Date('2026-12-14T04:30:00Z');
    const mb = market.toLowerCase();
    const other = await insertCompanyLead(db, market, { lead: { stage: 'contacted' } });
    const ft = await insertDraft(db, {
      leadId: other.lead.id,
      kind: 'first_touch',
      status: 'sent',
    });
    const fu = await insertDraft(db, { leadId: other.lead.id, kind: 'follow_up', status: 'sent' });
    await insertMessage(db, {
      leadId: other.lead.id,
      direction: 'out',
      mailboxId: mb,
      draftId: ft.id,
      sentAt: after,
    });
    await insertMessage(db, {
      leadId: other.lead.id,
      direction: 'out',
      mailboxId: mb,
      draftId: ft.id,
      sentAt: hours(now, -1),
    });
    // Not counted: before midnight, a follow-up, the other mailbox, inbound.
    await insertMessage(db, {
      leadId: other.lead.id,
      direction: 'out',
      mailboxId: mb,
      draftId: ft.id,
      sentAt: before,
    });
    await insertMessage(db, {
      leadId: other.lead.id,
      direction: 'out',
      mailboxId: mb,
      draftId: fu.id,
      sentAt: after,
    });
    await insertMessage(db, {
      leadId: other.lead.id,
      direction: 'out',
      mailboxId: market === 'IN' ? 'us' : 'in',
      draftId: ft.id,
      sentAt: after,
    });
    await insertMessage(db, {
      leadId: other.lead.id,
      direction: 'in',
      mailboxId: mb,
      receivedAt: after,
    });
    const ctx = await load(s, market);
    expect(ctx.counts.mailboxNewContactsToday).toBe(2);
  });

  it('counts outbound to the contact domain in the rolling last 24 hours', async () => {
    const s = await scenario(market);
    const now = NOW[market];
    const domain = s.contact.email.split('@')[1]!;
    const other = await insertCompanyLead(db, market);
    const mb = market.toLowerCase();
    await insertMessage(db, {
      leadId: other.lead.id,
      direction: 'out',
      mailboxId: mb,
      toDomain: domain,
      sentAt: hours(now, -23),
    });
    await insertMessage(db, {
      leadId: other.lead.id,
      direction: 'out',
      mailboxId: mb,
      toDomain: domain,
      sentAt: hours(now, -25),
    });
    await insertMessage(db, {
      leadId: other.lead.id,
      direction: 'out',
      mailboxId: mb,
      toDomain: `x-${domain}`,
      sentAt: hours(now, -1),
    });
    await insertMessage(db, {
      leadId: other.lead.id,
      direction: 'in',
      mailboxId: mb,
      toDomain: domain,
      receivedAt: hours(now, -1),
    });
    const ctx = await load(s, market);
    expect(ctx.counts.domainSentLast24h).toBe(1);
  });

  it('counts country and campaign sends since the market midnight', async () => {
    const s = await scenario(market);
    const now = NOW[market];
    const mb = market.toLowerCase();
    const sameCampaign = await insertLead(db, {
      companyId: (await insertCompanyLead(db, market)).company.id,
      campaignId: s.campaign.id,
    });
    const otherCampaign = await insertCampaign(db, { country: market });
    const otherLead = await insertLead(db, {
      companyId: (await insertCompanyLead(db, market)).company.id,
      campaignId: otherCampaign.id,
    });
    const foreign = await insertCompanyLead(db, market === 'IN' ? 'US' : 'IN');
    const draftFor = (leadId: string) => insertDraft(db, { leadId, status: 'sent' });
    const d1 = await draftFor(sameCampaign.id);
    const d2 = await draftFor(otherLead.id);
    const d3 = await draftFor(foreign.lead.id);
    await insertMessage(db, {
      leadId: sameCampaign.id,
      direction: 'out',
      mailboxId: mb,
      draftId: d1.id,
      sentAt: hours(now, -1),
    });
    await insertMessage(db, {
      leadId: sameCampaign.id,
      direction: 'out',
      mailboxId: mb,
      draftId: d1.id,
      sentAt: hours(now, -2),
    });
    await insertMessage(db, {
      leadId: otherLead.id,
      direction: 'out',
      mailboxId: mb,
      draftId: d2.id,
      sentAt: hours(now, -1),
    });
    // Yesterday (before midnight) and another country: not counted.
    await insertMessage(db, {
      leadId: sameCampaign.id,
      direction: 'out',
      mailboxId: mb,
      draftId: d1.id,
      sentAt: hours(now, -14),
    });
    await insertMessage(db, {
      leadId: foreign.lead.id,
      direction: 'out',
      mailboxId: market === 'IN' ? 'us' : 'in',
      draftId: d3.id,
      sentAt: hours(now, -1),
    });
    const ctx = await load(s, market);
    expect(ctx.counts.campaignSentToday).toBe(2);
    expect(ctx.counts.countrySentToday).toBe(3);
  });

  it('otherLeadContacted is true when another lead of the company was contacted', async () => {
    const s = await scenario(market);
    const c2 = await insertCampaign(db, { country: market });
    const other = await insertLead(db, {
      companyId: s.company.id,
      campaignId: c2.id,
      stage: 'new',
    });
    expect((await load(s, market)).lead.otherLeadContacted).toBe(false);
    for (const stage of [
      'contacted',
      'replied',
      'meeting_booked',
      'proposal_sent',
      'won',
    ] as const) {
      const c = await insertCampaign(db, { country: market });
      const l = await insertLead(db, { companyId: s.company.id, campaignId: c.id, stage });
      expect((await load(s, market)).lead.otherLeadContacted).toBe(true);
      await db.update(leadTable).set({ stage: 'lost' }).where(eq(leadTable.id, l.id));
    }
    expect(other.stage).toBe('new');
  });

  it('reads suppression, the kill switch, a paused mailbox and holidays', async () => {
    const s = await scenario(market);
    await addSuppression(db, { domain: s.contact.email.split('@')[1]!, reason: 'manual' });
    await db
      .update(appSetting)
      .set({ value: { engaged: true } })
      .where(eq(appSetting.key, 'kill_switch'));
    await db.update(mailbox).set({ paused: true }).where(eq(mailbox.id, market.toLowerCase()));
    await db.insert(holiday).values({ country: market, date: '2026-12-31', name: 'Admin entry' });
    const ctx = await load(s, market);
    expect(ctx.suppressed).toEqual({ email: false, domain: true });
    expect(ctx.killSwitch).toBe(true);
    expect(ctx.mailbox!.paused).toBe(true);
    expect(ctx.holidays.has('2026-12-31')).toBe(true);
    if (market === 'US') {
      expect(ctx.holidays.has('2026-12-25')).toBe(true);
      expect(ctx.holidays.has('2027-01-01')).toBe(true);
    }
    const r = checkSendable(ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reasons).toContain('kill_switch');
      expect(r.reasons).toContain('mailbox_paused');
      expect(r.reasons).toContain('domain_suppressed');
    }
  });

  it('fails closed: a missing or malformed kill switch setting reads as engaged', async () => {
    const s = await scenario(market);
    await db
      .update(appSetting)
      .set({ value: { engaged: 'no' } })
      .where(eq(appSetting.key, 'kill_switch'));
    expect((await load(s, market)).killSwitch).toBe(true);
    await db.delete(appSetting).where(eq(appSetting.key, 'kill_switch'));
    expect((await load(s, market)).killSwitch).toBe(true);
  });

  it('no mailbox for the country -> mailbox null', async () => {
    const s = await scenario(market);
    await db.delete(mailbox).where(eq(mailbox.id, market.toLowerCase()));
    expect((await load(s, market)).mailbox).toBeNull();
  });

  it('refuses mismatched ids instead of assembling a wrong context', async () => {
    const s = await scenario(market);
    const stranger = await insertCompanyLead(db, market);
    const strangerContact = await insertContact(db, { companyId: stranger.company.id });
    const strangerDraft = await insertDraft(db, { leadId: stranger.lead.id });
    await expect(load(s, market, { contactId: strangerContact.id })).rejects.toThrow(
      /^loadSendContext: /,
    );
    await expect(load(s, market, { draftId: strangerDraft.id })).rejects.toThrow(
      /^loadSendContext: /,
    );
    await expect(load(s, market, { leadId: randomUUID() })).rejects.toThrow(/^loadSendContext: /);
    await expect(load(s, market, { contactId: randomUUID() })).rejects.toThrow(
      /^loadSendContext: /,
    );
    await expect(load(s, market, { draftId: randomUUID() })).rejects.toThrow(/^loadSendContext: /);
  });
});
