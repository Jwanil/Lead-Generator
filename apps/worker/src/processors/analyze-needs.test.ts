import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { AuditSummary } from '@leadgen/core/needs';
import { BudgetExceededError } from '@leadgen/core/usage';
import { activity, audit, company, lead, needSignal } from '@leadgen/db';
import { insertCompanyLead, resetData } from '@leadgen/db/testing';
import {
  FakeLlmProvider,
  LlmOutputInvalidError,
  LlmRateLimitedError,
} from '@leadgen/integrations/llm';
import {
  DEFAULT_FAKE_PLACES_FIXTURES,
  FakePlacesClient,
  type PlaceDetails,
  type PlaceReviewSnippet,
} from '@leadgen/integrations/places';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createAnalyzeNeedsProcessor } from './analyze-needs';

let deps: TestWorkerDeps;
beforeEach(async () => {
  if (deps) await deps.close();
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
});
afterAll(async () => {
  await deps?.close();
});

const REVIEWS: PlaceReviewSnippet[] = [
  {
    text: 'The staff are lovely but they never pick up the phone when you call them during the day',
    rating: 3,
  },
  {
    text: 'I tried to book twice and they never pick up the phone, so I just walked in at lunch time instead',
    rating: 2,
  },
  {
    text: 'Clean clinic and a very friendly doctor who explained everything clearly to me',
    rating: 5,
  },
];
const COUNT = 4217;

function placesWith(id: string, reviews: PlaceReviewSnippet[], patch: Partial<PlaceDetails> = {}) {
  const base = DEFAULT_FAKE_PLACES_FIXTURES.details.FAKE_IN_001!;
  return new FakePlacesClient({
    fixtures: {
      ...DEFAULT_FAKE_PLACES_FIXTURES,
      details: { [id]: { ...base, id, userRatingCount: COUNT, ...patch } },
      reviews: { [id]: reviews },
    },
  });
}

const okAudit = (patch: Partial<AuditSummary> = {}): AuditSummary => ({
  status: 'ok',
  https: true,
  certValid: true,
  mobileOk: true,
  lighthouse: { performance: 90, seo: 90, accessibility: 90, bestPractices: 90 },
  copyrightYear: 2026,
  tech: ['WordPress'],
  oldStack: false,
  widgets: {
    booking: false,
    scheduling: false,
    quoteForm: false,
    chat: false,
    ecommerce: false,
    whatsapp: false,
  },
  payments: { upi: false, razorpay: false, stripe: false, paypal: false, other: false },
  catalogue: false,
  forms: { html: 1, pdf: 0 },
  contact: { emails: [], contactFormUrl: null, phoneOnly: false, whatsappOnly: false },
  agencyCredit: null,
  siteLanguage: 'en',
  ...patch,
});

async function seedAudit(companyId: string, summary: AuditSummary) {
  await deps.db
    .insert(audit)
    .values({ companyId, url: 'https://x.example/', raw: { summary }, status: 'ok' });
}

const run = (leadId: string) => runJob(createAnalyzeNeedsProcessor(deps), 'lead', { leadId });

async function rows(leadId: string) {
  return deps.db.select().from(needSignal).where(eq(needSignal.leadId, leadId));
}
async function leadRow(leadId: string) {
  return (await deps.db.select().from(lead).where(eq(lead.id, leadId)))[0]!;
}
async function acts(leadId: string, type: string) {
  return (await deps.db.select().from(activity).where(eq(activity.leadId, leadId))).filter(
    (a) => a.type === type,
  );
}

function words(s: string) {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}
function shares8(stored: string, snippet: string): boolean {
  const n = ' ' + words(stored).join(' ') + ' ';
  const w = words(snippet);
  for (let i = 0; i + 8 <= w.length; i++)
    if (n.includes(' ' + w.slice(i, i + 8).join(' ') + ' ')) return true;
  return false;
}

async function seedIn(placeId = 'FAKE_IN_001') {
  const r = await insertCompanyLead(deps.db, 'IN', {
    company: { placeId, websiteUrl: null, hasWebsite: false, domain: null },
    campaign: true,
  });
  deps.integrations.places = placesWith(placeId, REVIEWS);
  return r;
}

describe('analyze-needs', () => {
  it('IN: no website plus live reviews gives rule and LLM needs, analysis, size band, score job', async () => {
    const { lead: l, company: c } = await seedIn();
    await run(l.id);
    const needs = await rows(l.id);
    const web = needs.find((n) => n.service === 'website')!;
    expect(web.source).toBe('rule');
    expect(web.ruleKey).toBe('no_website');
    const llm = needs.filter((n) => n.source === 'llm');
    expect(llm.length).toBeGreaterThan(0);
    for (const n of llm) expect(n.evidenceRefs.length).toBeGreaterThan(0);
    const row = await leadRow(l.id);
    expect(row.needsStatus).toBe('found');
    const analysis = row.analysis as Record<string, unknown>;
    expect(analysis.llm).toBe('ok');
    expect(analysis.model).toBe('claude-sonnet-5-5');
    expect(analysis.promptVersion).toBe('analyze-needs.v1');
    expect(analysis.provider).toBe('fake');
    const [co] = await deps.db.select().from(company).where(eq(company.id, c.id));
    expect(co!.sizeBand).toBeTruthy();
    expect(await acts(l.id, 'needs.analyzed')).toHaveLength(1);
    const job = deps.enqueued.find((j) => j.queue === 'score');
    expect(job?.data).toEqual({ leadId: l.id, trigger: 'needs_analyzed' });
  });

  it('US: plumber with a site but no quote form or scheduling gets booking/automation from rules', async () => {
    const r = await insertCompanyLead(deps.db, 'US', {
      company: { placeId: 'FAKE_US_001' },
      campaign: true,
    });
    await seedAudit(r.company.id, okAudit());
    deps.integrations.places = placesWith('FAKE_US_001', []);
    await run(r.lead.id);
    const rule = (await rows(r.lead.id)).filter((n) => n.source === 'rule').map((n) => n.service);
    expect(rule.some((s) => s === 'booking' || s === 'automation')).toBe(true);
  });

  it('drops an LLM need citing an unknown fact and records it', async () => {
    const { lead: l } = await seedIn();
    deps.integrations.llm = new FakeLlmProvider({
      responders: {
        analyze_needs: () => ({
          needs: [
            { service: 'seo_local', evidence: 'invented', evidence_refs: ['F99'], confidence: 0.9 },
            {
              service: 'booking',
              evidence: 'Website kind: none',
              evidence_refs: ['F1'],
              confidence: 0.6,
            },
          ],
          business_size_estimate: 'small',
          digital_maturity: 2,
          best_angle: 'Get online',
          do_not_contact_reason: null,
        }),
      },
    });
    await run(l.id);
    const analysis = (await leadRow(l.id)).analysis as { dropped: unknown[] };
    expect(analysis.dropped).toEqual([{ service: 'seo_local', reason: 'unknown_ref' }]);
    expect((await rows(l.id)).some((n) => n.service === 'seo_local')).toBe(false);
  });

  it('LLM output invalid: rules only, llm failed, never pending', async () => {
    const { lead: l } = await seedIn();
    deps.integrations.llm = new FakeLlmProvider({
      responders: {
        analyze_needs: () => {
          throw new LlmOutputInvalidError();
        },
      },
    });
    await run(l.id);
    const row = await leadRow(l.id);
    expect(row.needsStatus).toBe('found');
    expect((row.analysis as { llm: string }).llm).toBe('failed');
    expect((await rows(l.id)).every((n) => n.source === 'rule')).toBe(true);
  });

  it('a rate limit propagates and leaves the lead untouched', async () => {
    const { lead: l } = await seedIn();
    deps.integrations.llm = new FakeLlmProvider({
      responders: {
        analyze_needs: () => {
          throw new LlmRateLimitedError('limit', 1000);
        },
      },
    });
    await expect(run(l.id)).rejects.toBeInstanceOf(LlmRateLimitedError);
    expect((await leadRow(l.id)).needsStatus).toBe('pending');
  });

  it('no rule hits and no LLM needs gives no_clear_need', async () => {
    const r = await insertCompanyLead(deps.db, 'IN', {
      company: { placeId: 'FAKE_IN_001' },
      campaign: true,
    });
    await seedAudit(
      r.company.id,
      okAudit({
        widgets: {
          booking: true,
          scheduling: true,
          quoteForm: true,
          chat: true,
          ecommerce: true,
          whatsapp: false,
        },
      }),
    );
    deps.integrations.places = placesWith('FAKE_IN_001', [], { userRatingCount: 10 });
    deps.integrations.llm = new FakeLlmProvider({
      responders: {
        analyze_needs: () => ({
          needs: [],
          business_size_estimate: 'solo',
          digital_maturity: 4,
          best_angle: '',
          do_not_contact_reason: null,
        }),
      },
    });
    await run(r.lead.id);
    expect((await leadRow(r.lead.id)).needsStatus).toBe('no_clear_need');
    expect(await rows(r.lead.id)).toHaveLength(0);
  });

  it('stores do_not_contact_reason as a note flag without changing the stage', async () => {
    const { lead: l } = await seedIn();
    deps.integrations.llm = new FakeLlmProvider({
      responders: {
        analyze_needs: () => ({
          needs: [],
          business_size_estimate: 'small',
          digital_maturity: 3,
          best_angle: 'x',
          do_not_contact_reason: 'Looks like a franchise',
        }),
      },
    });
    await run(l.id);
    const row = await leadRow(l.id);
    expect(row.stage).toBe(l.stage);
    expect((row.analysis as { doNotContactReason: string }).doNotContactReason).toBe(
      'Looks like a franchise',
    );
    const notes = await acts(l.id, 'note');
    expect(notes).toHaveLength(1);
    expect(notes[0]!.payload).toMatchObject({
      flag: 'do_not_contact',
      reason: 'Looks like a franchise',
    });
  });

  it('never stores review text, opening hours or the exact review count', async () => {
    const { lead: l } = await seedIn();
    // The fake LLM cites every fact, including review and opening-hours facts, and echoes them.
    deps.integrations.llm = new FakeLlmProvider({
      responders: {
        analyze_needs: (req) => {
          const lines = [...req.prompt.matchAll(/^(F\d+): (.*)$/gm)];
          return {
            needs: lines.map((m) => ({
              service: 'ai_assistant' as const,
              evidence: `${m[2]!.replace(/\s*\[service:[a-z_]+\]/, '')} (${COUNT} reviews)`,
              evidence_refs: [m[1]!],
              confidence: 0.6,
            })),
            business_size_estimate: 'medium' as const,
            digital_maturity: 2 as const,
            best_angle: `${REVIEWS[0]!.text} ${COUNT}`,
            do_not_contact_reason: null,
          };
        },
      },
    });
    await run(l.id);
    const row = await leadRow(l.id);
    const stored = [JSON.stringify(row.analysis), ...(await rows(l.id)).map((n) => n.evidence)];
    for (const s of stored) {
      expect(s).not.toContain(String(COUNT));
      for (const r of REVIEWS) expect(shares8(s, r.text)).toBe(false);
      expect(s).not.toMatch(/Monday: 9:00/);
    }
  });

  it('re-running replaces the need rows', async () => {
    const { lead: l } = await seedIn();
    await run(l.id);
    const first = (await rows(l.id)).length;
    await run(l.id);
    expect(await rows(l.id)).toHaveLength(first);
  });

  it('budget exceeded for Places: runs on rules and LLM with no review data', async () => {
    const { lead: l } = await seedIn();
    class Broke extends FakePlacesClient {
      override async details(): Promise<PlaceDetails | null> {
        throw new BudgetExceededError('google_places', 'details', 'day');
      }
      override async reviews(): Promise<PlaceReviewSnippet[]> {
        throw new BudgetExceededError('google_places', 'reviews', 'day');
      }
    }
    deps.integrations.places = new Broke();
    await run(l.id);
    expect((await leadRow(l.id)).needsStatus).toBe('found');
  });
});
