import { CURRENCY_BY_COUNTRY, ACTIVITY_TYPES } from '@leadgen/core/domain';
import { classifyWebsite, normaliseDomain } from '@leadgen/core/dedupe';
import { cityTier, timezoneFor } from '@leadgen/core/geo';
import { BudgetExceededError } from '@leadgen/core/usage';
import { recordActivity } from '@leadgen/db/repo/activity';
import { loadEnrichTarget, saveEnrichment } from '@leadgen/db/repo/enrich';
import { pickWebsiteCandidate, type SearchResult } from '@leadgen/integrations/search';
import type { Processor, WorkerDeps } from '../deps';

const originOf = (url: string): string => `${new URL(url).origin}/`;

/**
 * Finds a missing website (or social page) through SearchProvider, fills timezone, currency
 * and city tier, then hands the lead to `audit` (own site) or `analyze-needs` (no site).
 * A site found by search is our own discovery, so its source is 'website', not 'places'.
 */
export function createEnrichProcessor(deps: WorkerDeps): Processor<'enrich'> {
  return async (job) => {
    const { leadId } = job.data;
    const t = await loadEnrichTarget(deps.db, leadId);
    if (!t) {
      deps.logger.warn({ leadId }, 'enrich: lead not found');
      return;
    }

    const fill: Parameters<typeof saveEnrichment>[2] = {};
    if (!t.timezone) {
      const tz = timezoneFor(t.country, t.region);
      if (tz) fill.timezone = tz;
    }
    if (!t.currency) {
      const cur = (CURRENCY_BY_COUNTRY as Record<string, string>)[t.country];
      if (cur) fill.currency = cur;
    }
    if (t.cityTier == null && t.city) {
      const tier = cityTier(t.country, t.city);
      if (tier != null) fill.cityTier = tier;
    }

    const social = [...t.socialLinks];
    const addSocial = (u: string | null) => {
      if (u && !social.includes(u)) social.push(u);
    };
    const kind = classifyWebsite(t.websiteUrl);
    if (kind === 'social') addSocial(t.websiteUrl);

    let websiteFound = kind === 'own';
    let payload: Record<string, unknown>;
    if (kind === 'own') {
      Object.assign(fill, { hasWebsite: true, domain: normaliseDomain(t.websiteUrl) });
      payload = { websiteFound: true, via: 'existing' };
    } else {
      let results: SearchResult[] | null = null;
      try {
        results = await deps.integrations.search.search(
          `"${t.name}" ${t.city ?? ''}`,
          { country: t.country, count: 10 },
          {},
        );
      } catch (err) {
        if (!(err instanceof BudgetExceededError)) throw err;
      }
      if (results === null) {
        payload = { searchSkipped: 'budget' };
      } else {
        const pick = pickWebsiteCandidate(results, { name: t.name, city: t.city });
        if (pick?.kind === 'own') {
          const url = originOf(pick.url);
          Object.assign(fill, {
            websiteUrl: url,
            websiteSource: 'website',
            hasWebsite: true,
            domain: normaliseDomain(url),
          });
          websiteFound = true;
        } else {
          if (pick?.kind === 'social') addSocial(pick.url);
          fill.hasWebsite = false;
        }
        payload = { websiteFound, via: 'search' };
      }
    }
    if (social.length !== t.socialLinks.length) fill.socialLinks = social;

    await saveEnrichment(deps.db, t.companyId, fill);
    await recordActivity(deps.db, {
      leadId: t.leadId,
      actor: 'system',
      type: ACTIVITY_TYPES.companyEnriched,
      payload,
    });
    if (websiteFound) {
      await deps.enqueue('audit', 'site', { companyId: t.companyId, leadId: t.leadId });
    } else {
      await deps.enqueue('analyze-needs', 'lead', { leadId: t.leadId });
    }
  };
}
