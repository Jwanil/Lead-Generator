import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuditSummary } from '@leadgen/core/needs';
import { audit, company, contact } from '../schema';
import { createTestDb, insertCompanyLead, insertContact, resetData } from '../testing';
import {
  latestAuditSummary,
  loadAuditTarget,
  saveAudit,
  screenshotKeyFor,
  upsertSiteContacts,
} from './audit';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const summary: AuditSummary = {
  status: 'ok',
  https: true,
  certValid: true,
  mobileOk: true,
  lighthouse: null,
  copyrightYear: 2024,
  tech: [],
  oldStack: false,
  widgets: {
    booking: false,
    scheduling: false,
    quoteForm: false,
    chat: false,
    ecommerce: false,
    whatsapp: true,
  },
  payments: { upi: false, razorpay: false, stripe: false, paypal: false, other: false },
  catalogue: false,
  forms: { html: 0, pdf: 0 },
  contact: { emails: [], contactFormUrl: null, phoneOnly: false, whatsappOnly: false },
  agencyCredit: null,
  siteLanguage: 'en',
};

const analysis = {
  summary,
  emails: [{ email: 'a@x.example', sourceUrl: 'https://x.example/c', role: false }],
  socialLinks: ['https://facebook.com/x'],
  locationsCount: 2,
  raw: { pages: 1 },
};

describe('screenshotKeyFor', () => {
  it('uses the date in the given time zone', () => {
    const at = new Date('2026-12-14T05:30:00Z');
    expect(screenshotKeyFor('c1', at, 'Asia/Kolkata')).toBe('screenshots/c1/20261214.png');
    expect(screenshotKeyFor('c1', at, 'America/Chicago')).toBe('screenshots/c1/20261213.png');
  });
});

describe.each(['IN', 'US'] as const)('audit repo (%s)', (preset) => {
  it('loadAuditTarget returns the company website and null for a missing lead', async () => {
    const { company: c, lead: l } = await insertCompanyLead(db, preset);
    expect(await loadAuditTarget(db, l.id)).toEqual({
      timezone: c.timezone,
      leadId: l.id,
      companyId: c.id,
      country: c.country,
      websiteUrl: c.websiteUrl,
      domain: c.domain,
    });
    expect(await loadAuditTarget(db, '00000000-0000-0000-0000-000000000000')).toBeNull();
  });

  it('saveAudit stores the row and updates the company', async () => {
    const { company: c } = await insertCompanyLead(db, preset, {
      company: { socialLinks: ['https://instagram.com/x'] },
    });
    const at = new Date('2026-12-14T05:30:00Z');
    const id = await saveAudit(db, {
      companyId: c.id,
      url: 'https://x.example/',
      status: 'ok',
      pagesCrawled: 3,
      analysis,
      screenshotKey: 'screenshots/c/20261214.png',
      perfProvider: 'fake',
      at,
    });
    const [a] = await db.select().from(audit).where(eq(audit.id, id));
    expect(a).toMatchObject({
      status: 'ok',
      pagesCrawled: 3,
      https: true,
      siteLanguage: 'en',
      perfProvider: 'fake',
      screenshotKey: 'screenshots/c/20261214.png',
      emailsFound: ['a@x.example'],
    });
    expect(a!.runAt).toEqual(at);
    expect((a!.widgets as { whatsapp: boolean }).whatsapp).toBe(true);
    const [co] = await db.select().from(company).where(eq(company.id, c.id));
    expect(co!.siteLanguage).toBe('en');
    expect(co!.locationsCount).toBe(2);
    expect(co!.socialLinks).toEqual(['https://instagram.com/x', 'https://facebook.com/x']);
    const latest = await latestAuditSummary(db, c.id);
    expect(latest?.auditId).toBe(id);
    expect(latest?.summary.widgets.whatsapp).toBe(true);
    expect(latest?.runAt).toEqual(at);
  });

  it('saveAudit without analysis leaves the company alone; latest summary is null', async () => {
    const { company: c } = await insertCompanyLead(db, preset);
    await saveAudit(db, {
      companyId: c.id,
      url: 'https://x.example/',
      status: 'error',
      pagesCrawled: 0,
      analysis: null,
      screenshotKey: null,
      perfProvider: null,
      at: new Date(),
    });
    const [co] = await db.select().from(company).where(eq(company.id, c.id));
    expect(co!.siteLanguage).toBeNull();
    expect(await latestAuditSummary(db, c.id)).toBeNull();
  });

  it('latestAuditSummary returns the newest audit', async () => {
    const { company: c } = await insertCompanyLead(db, preset);
    const base = {
      companyId: c.id,
      url: 'https://x.example/',
      status: 'ok' as const,
      pagesCrawled: 1,
      screenshotKey: null,
      perfProvider: null,
    };
    await saveAudit(db, { ...base, analysis, at: new Date('2026-01-01T00:00:00Z') });
    const newer = await saveAudit(db, {
      ...base,
      analysis: { ...analysis, summary: { ...summary, copyrightYear: 2026 } },
      at: new Date('2026-02-01T00:00:00Z'),
    });
    const latest = await latestAuditSummary(db, c.id);
    expect(latest?.auditId).toBe(newer);
    expect(latest?.summary.copyrightYear).toBe(2026);
  });

  it('upsertSiteContacts inserts, then updates without resetting status', async () => {
    const { company: c } = await insertCompanyLead(db, preset);
    const at = new Date('2026-12-14T05:30:00Z');
    const n = await upsertSiteContacts(
      db,
      c.id,
      [{ email: 'Info@X.example', sourceUrl: 'https://x.example/c', role: true, mxOk: true }],
      at,
    );
    expect(n).toBe(1);
    let [row] = await db.select().from(contact).where(eq(contact.companyId, c.id));
    expect(row).toMatchObject({
      email: 'info@x.example',
      roleAddress: true,
      consentBasis: 'legitimate_interest',
      mxOk: true,
      status: 'active',
    });
    await db.update(contact).set({ status: 'unsubscribed' }).where(eq(contact.id, row!.id));
    await upsertSiteContacts(
      db,
      c.id,
      [{ email: 'info@x.example', sourceUrl: 'https://x.example/about', role: true, mxOk: false }],
      at,
    );
    const rows = await db.select().from(contact).where(eq(contact.companyId, c.id));
    expect(rows).toHaveLength(1);
    [row] = rows;
    expect(row).toMatchObject({
      status: 'unsubscribed',
      mxOk: false,
      emailSourceUrl: 'https://x.example/about',
    });
    expect(await upsertSiteContacts(db, c.id, [], at)).toBe(0);
    await insertContact(db, { companyId: c.id });
  });
});
