import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addSuppression } from '@leadgen/db/repo/suppression';
import { activity, audit, company, contact } from '@leadgen/db';
import { insertCompanyLead, resetData } from '@leadgen/db/testing';
import { FakePerformanceAuditor, FakeRenderer } from '@leadgen/integrations/audit';
import { FakeMxResolver, FixtureSiteFetcher } from '@leadgen/integrations/crawler';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createAuditProcessor } from './audit';

const page = (body: string, head = '') =>
  `<!doctype html><html lang="en"><head><title>T</title><meta name="viewport" content="width=device-width">${head}</head><body>${body}</body></html>`;

const SITES: Record<string, Record<string, string>> = {
  'smiledental.example': {
    '/': page(
      '<p>Smile Dental Ahmedabad, gentle dentistry for the whole family.</p><a href="https://wa.me/919876500101">WhatsApp us</a><a href="/contact">Contact</a><footer>&copy; 2025</footer>',
    ),
    '/contact': page(
      '<p>Write to info@smiledental.example or someone@gmail.com or spam@other-agency.example</p>',
    ),
  },
  'austinpipes.example': {
    '/': page('<a href="/contact">Contact us</a><p>Austin plumbing repairs</p>'),
    '/contact': page(
      '<form action="/quote" method="post"><input name="name"><input name="phone"><textarea name="msg"></textarea><button>Get a free quote</button></form>\n<p>office@austinpipes.example</p>',
    ),
  },
  'suppressedclinic.example': {
    '/': page('<a href="/contact">Contact</a>'),
    '/contact': page('<p>Mail info@suppressedclinic.example or someone@gmail.com</p>'),
  },
  'blockedsite.example': {
    '/robots.txt': 'User-agent: *\nDisallow: /\n',
    '/': page('<p>hidden info@blockedsite.example</p>'),
  },
};

let deps: TestWorkerDeps;
const make = async (o: { noMx?: string[] } = {}) => {
  deps = await createTestWorkerDeps({
    integrations: {
      siteFetcher: new FixtureSiteFetcher({ sites: SITES }),
      renderer: new FakeRenderer(),
      perf: new FakePerformanceAuditor(),
      mx: new FakeMxResolver({ noMx: o.noMx }),
    },
  });
  await resetData(deps.db);
  return deps;
};
afterAll(async () => deps?.close());
beforeEach(async () => {
  if (deps) await deps.close();
  await make();
});

const target = (preset: 'IN' | 'US', host: string, country = preset) =>
  insertCompanyLead(deps.db, preset, {
    company: { domain: host, websiteUrl: `https://${host}/`, country },
  });

const run = (companyId: string, leadId: string) =>
  runJob(createAuditProcessor(deps), 'site', { companyId, leadId });

describe('audit processor', () => {
  it('IN: stores audit, contacts, screenshot, activity and enqueues analyze-needs', async () => {
    const { company: c, lead: l } = await target('IN', 'smiledental.example');
    await run(c.id, l.id);
    const [a] = await deps.db.select().from(audit).where(eq(audit.companyId, c.id));
    expect(a).toMatchObject({
      status: 'ok',
      https: true,
      siteLanguage: 'en',
      perfProvider: 'fake',
    });
    expect(a!.pagesCrawled).toBeGreaterThanOrEqual(1);
    expect((a!.widgets as { whatsapp: boolean }).whatsapp).toBe(true);
    const raw = a!.raw as { summary: { status: string; widgets: { booking: boolean } } };
    expect(raw.summary.status).toBe('ok');
    expect(raw.summary.widgets.booking).toBe(false);
    const [co] = await deps.db.select().from(company).where(eq(company.id, c.id));
    expect(co!.siteLanguage).toBe('en');
    const contacts = await deps.db.select().from(contact).where(eq(contact.companyId, c.id));
    const emails = contacts.map((x) => x.email).sort();
    expect(emails).toEqual(['info@smiledental.example', 'someone@gmail.com']);
    const info = contacts.find((x) => x.email === 'info@smiledental.example')!;
    expect(info).toMatchObject({
      roleAddress: true,
      emailSourceUrl: 'https://smiledental.example/contact',
      consentBasis: 'legitimate_interest',
      mxOk: true,
    });
    expect(info.checkedAt).toEqual(deps.now());
    expect(a!.screenshotKey).toBe(`screenshots/${c.id}/20261214.png`);
    expect(existsSync(join(deps.dataDir, a!.screenshotKey!))).toBe(true);
    const acts = await deps.db.select().from(activity).where(eq(activity.leadId, l.id));
    expect(acts.map((x) => x.type)).toContain('audit.completed');
    expect(deps.enqueued.filter((j) => j.queue === 'analyze-needs')).toHaveLength(1);
    expect(deps.enqueued.find((j) => j.queue === 'analyze-needs')!.data).toEqual({ leadId: l.id });
  });

  it('US: quote form and role address', async () => {
    const { company: c, lead: l } = await target('US', 'austinpipes.example');
    await run(c.id, l.id);
    const [a] = await deps.db.select().from(audit).where(eq(audit.companyId, c.id));
    expect((a!.widgets as { quoteForm: boolean }).quoteForm).toBe(true);
    const [k] = await deps.db.select().from(contact).where(eq(contact.companyId, c.id));
    expect(k).toMatchObject({ email: 'office@austinpipes.example', roleAddress: true });
    // US company timezone Chicago: 05:30Z is still the 13th there.
    expect(a!.screenshotKey).toBe(`screenshots/${c.id}/20261213.png`);
  });

  it('robots.txt disallow: robots_blocked, no render, no contacts, analyze-needs enqueued', async () => {
    const { company: c, lead: l } = await target('US', 'blockedsite.example');
    await run(c.id, l.id);
    const [a] = await deps.db.select().from(audit).where(eq(audit.companyId, c.id));
    expect(a!.status).toBe('robots_blocked');
    expect(a!.screenshotKey).toBeNull();
    expect(await deps.db.select().from(contact)).toHaveLength(0);
    expect(deps.enqueued.filter((j) => j.queue === 'analyze-needs')).toHaveLength(1);
  });

  it('unreachable site', async () => {
    const { company: c, lead: l } = await target('IN', 'nowhere.example');
    await run(c.id, l.id);
    const [a] = await deps.db.select().from(audit).where(eq(audit.companyId, c.id));
    expect(a!.status).toBe('unreachable');
    expect(deps.enqueued.filter((j) => j.queue === 'analyze-needs')).toHaveLength(1);
  });

  it('no website: no audit row, analyze-needs enqueued', async () => {
    const { company: c, lead: l } = await insertCompanyLead(deps.db, 'IN', {
      company: { websiteUrl: null, domain: null, hasWebsite: false },
    });
    await run(c.id, l.id);
    expect(await deps.db.select().from(audit)).toHaveLength(0);
    expect(deps.enqueued.filter((j) => j.queue === 'analyze-needs')).toHaveLength(1);
  });

  it('records mx_ok = false for a domain without MX', async () => {
    await make({ noMx: ['smiledental.example'] });
    const { company: c, lead: l } = await target('IN', 'smiledental.example');
    await run(c.id, l.id);
    const k = await deps.db.select().from(contact).where(eq(contact.companyId, c.id));
    expect(k.find((x) => x.email === 'info@smiledental.example')!.mxOk).toBe(false);
    expect(k.find((x) => x.email === 'someone@gmail.com')!.mxOk).toBe(true);
  });

  it('does not store a suppressed email', async () => {
    // suppression rows survive resetData, so this uses its own host and a per-run address
    const email = `info@suppressedclinic.example`;
    await addSuppression(deps.db, { email, reason: 'manual' });
    const { company: c, lead: l } = await target('IN', 'suppressedclinic.example');
    await run(c.id, l.id);
    const k = await deps.db.select().from(contact).where(eq(contact.companyId, c.id));
    expect(k.map((x) => x.email)).toEqual(['someone@gmail.com']);
  });

  it('a second run updates the contact and keeps its status', async () => {
    const { company: c, lead: l } = await target('IN', 'smiledental.example');
    await run(c.id, l.id);
    await deps.db
      .update(contact)
      .set({ status: 'bounced' })
      .where(eq(contact.email, 'info@smiledental.example'));
    deps.now = () => new Date('2026-12-15T05:30:00Z');
    await run(c.id, l.id);
    const k = await deps.db.select().from(contact).where(eq(contact.companyId, c.id));
    expect(k).toHaveLength(2);
    const info = k.find((x) => x.email === 'info@smiledental.example')!;
    expect(info.status).toBe('bounced');
    expect(info.checkedAt).toEqual(new Date('2026-12-15T05:30:00Z'));
    expect(await deps.db.select().from(audit)).toHaveLength(2);
  });

  it('a renderer error gives status error and the pipeline continues', async () => {
    deps.integrations.renderer = {
      render: async () => {
        throw new Error('boom');
      },
      close: async () => undefined,
    };
    const { company: c, lead: l } = await target('IN', 'smiledental.example');
    await run(c.id, l.id);
    const [a] = await deps.db.select().from(audit).where(eq(audit.companyId, c.id));
    expect(a!.status).toBe('error');
    expect(deps.enqueued.filter((j) => j.queue === 'analyze-needs')).toHaveLength(1);
  });

  it('a performance budget stop leaves lighthouse empty', async () => {
    const { BudgetExceededError } = await import('@leadgen/core/usage');
    deps.integrations.perf = {
      name: 'fake',
      audit: async () => {
        throw new BudgetExceededError('pagespeed', 'run', 'day');
      },
    };
    const { company: c, lead: l } = await target('IN', 'smiledental.example');
    await run(c.id, l.id);
    const [a] = await deps.db.select().from(audit).where(eq(audit.companyId, c.id));
    expect(a!.status).toBe('ok');
    expect(a!.lighthouse).toBeNull();
  });
});
