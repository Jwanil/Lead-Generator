import { join } from 'node:path';
import { BudgetExceededError } from '@leadgen/core/usage';
import { ACTIVITY_TYPES } from '@leadgen/core/domain';
import { recordActivity } from '@leadgen/db/repo/activity';
import {
  loadAuditTarget,
  saveAudit,
  screenshotKeyFor,
  upsertSiteContacts,
} from '@leadgen/db/repo/audit';
import { suppressionStatus } from '@leadgen/db/repo/suppression';
import { analyzeSite, type LighthouseScores, type SiteAnalysis } from '@leadgen/integrations/audit';
import type { CrawlResult } from '@leadgen/integrations/crawler';
import type { Processor, WorkerDeps } from '../deps';

const FREE_MAIL = new Set([
  'gmail.com',
  'yahoo.com',
  'yahoo.co.in',
  'outlook.com',
  'hotmail.com',
  'rediffmail.com',
]);

const bareHost = (d: string) =>
  d
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');

function urlHost(url: string): string | null {
  try {
    return bareHost(new URL(url).hostname);
  } catch {
    return null;
  }
}

export function createAuditProcessor(deps: WorkerDeps): Processor<'audit'> {
  const { db, logger, integrations } = deps;
  const next = (leadId: string) => deps.enqueue('analyze-needs', 'lead', { leadId });

  return async (job) => {
    const { leadId } = job.data;
    const target = await loadAuditTarget(db, leadId);
    if (!target) {
      logger.warn({ leadId }, 'audit: lead not found');
      return;
    }
    const at = deps.now();
    if (!target.websiteUrl) {
      await recordActivity(db, {
        leadId,
        actor: 'system',
        type: ACTIVITY_TYPES.auditCompleted,
        payload: { status: 'no_website' },
      });
      await next(leadId);
      return;
    }

    const url = target.websiteUrl;
    let status: 'ok' | 'unreachable' | 'robots_blocked' | 'error';
    let crawl: CrawlResult | null = null;
    let analysis: SiteAnalysis | null;
    let screenshotKey: string | null = null;
    let perfName: string | null = null;
    try {
      crawl = await integrations.siteFetcher.fetchSite(url, {
        maxPages: deps.config.crawlMaxPages,
      });
      status = crawl.status;
      let rendered = null;
      let scores: LighthouseScores | null = null;
      const first = crawl.pages[0];
      if (crawl.status === 'ok' && first) {
        const tz = target.timezone ?? 'UTC';
        const key = screenshotKeyFor(target.companyId, at, tz);
        rendered = await integrations.renderer.render(first.finalUrl, {
          screenshotPath: join(deps.dataDir, key),
          html: deps.config.siteFetchMode === 'fake' ? first.html : undefined,
        });
        if (rendered.screenshotPath) screenshotKey = key;
        try {
          scores = await integrations.perf.audit(first.finalUrl);
          perfName = integrations.perf.name;
        } catch (err) {
          if (!(err instanceof BudgetExceededError)) {
            logger.warn({ companyId: target.companyId, err }, 'audit: performance audit failed');
          }
        }
      }
      analysis = analyzeSite(crawl, rendered, scores, at);
    } catch (err) {
      status = 'error';
      screenshotKey = null;
      analysis = null;
      logger.error({ companyId: target.companyId, err }, 'audit: crawl or render failed');
    }

    await saveAudit(db, {
      companyId: target.companyId,
      url,
      status,
      pagesCrawled: crawl?.pages.length ?? 0,
      analysis,
      screenshotKey,
      perfProvider: perfName,
      at,
    });

    if (status === 'ok' && analysis) {
      const companyHost = target.domain ? bareHost(target.domain) : urlHost(url);
      const mxCache = new Map<string, boolean | null>();
      const keep: Parameters<typeof upsertSiteContacts>[2] = [];
      for (const e of analysis.emails) {
        const email = e.email.trim().toLowerCase();
        const domain = email.slice(email.lastIndexOf('@') + 1);
        if (!(domain === companyHost || FREE_MAIL.has(domain))) continue;
        const sup = await suppressionStatus(db, email);
        if (sup.email || sup.domain) continue;
        if (!mxCache.has(domain)) {
          mxCache.set(domain, await integrations.mx.hasMx(domain).catch(() => null));
        }
        keep.push({
          email,
          sourceUrl: e.sourceUrl,
          role: e.role,
          mxOk: mxCache.get(domain) ?? null,
        });
      }
      await upsertSiteContacts(db, target.companyId, keep, at);
    }

    await recordActivity(db, {
      leadId,
      actor: 'system',
      type: ACTIVITY_TYPES.auditCompleted,
      payload: { status, pages: crawl?.pages.length ?? 0 },
    });
    await next(leadId);
  };
}
