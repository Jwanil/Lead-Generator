import { classifyWebsite } from '@leadgen/core/dedupe';
import type { NeedService } from '@leadgen/core/domain';
import {
  buildFacts,
  countSlowResponseMentions,
  mergeNeeds,
  needsStatus,
  runNeedRules,
  sizeBandFrom,
  validateLlmNeeds,
  type NeedSignal,
} from '@leadgen/core/needs';
import { BudgetExceededError } from '@leadgen/core/usage';
import { recordActivity } from '@leadgen/db/repo/activity';
import { loadNeedsTarget, saveNeeds, type LeadAnalysis } from '@leadgen/db/repo/needs';
import { LlmRateLimitedError } from '@leadgen/integrations/llm';
import type { PlaceDetails, PlaceReviewSnippet } from '@leadgen/integrations/places';
import { loadPrompt, renderPrompt } from '@leadgen/prompts';
import { analyzeNeedsV1Schema } from '@leadgen/prompts/schemas';
import type { Processor, WorkerDeps } from '../deps';

const FALLBACK_EVIDENCE = 'Customer reviews on Google point to this need';

const normWords = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

/**
 * Places content (review snippets, opening hours, exact review count) must never be stored.
 * `quotes` finds a run of 8 words (or a whole short snippet of 3 or more words) from any
 * protected text inside a candidate string.
 */
class PlacesScrubber {
  private readonly protectedWords: string[][];
  private readonly count: number | null;
  constructor(protectedTexts: string[], count: number | null) {
    this.protectedWords = protectedTexts.map(normWords).filter((w) => w.length >= 3);
    this.count = count;
  }
  quotes(text: string): boolean {
    const hay = ` ${normWords(text).join(' ')} `;
    for (const w of this.protectedWords) {
      const n = Math.min(8, w.length);
      for (let i = 0; i + n <= w.length; i++) {
        if (hay.includes(` ${w.slice(i, i + n).join(' ')} `)) return true;
      }
    }
    return false;
  }
  /** Drops the exact review count from free text. */
  stripCount(text: string): string {
    return this.count == null ? text : text.replace(new RegExp(`\\b${this.count}\\b`, 'g'), 'many');
  }
  /** Free text from the LLM that is not tied to a fact: removed when it quotes Places data. */
  clean(text: string | null): string | null {
    if (text == null) return null;
    const t = this.stripCount(text);
    return this.quotes(t) ? null : t;
  }
}

/** "F1: text [service:xxx]" lines, the shape the fake LLM parses. */
function renderFacts(facts: { id: string; text: string }[], rules: NeedSignal[]): string {
  return facts
    .map((f) => {
      const rule = rules.find((r) => r.evidence === f.text);
      const slow =
        /^Review: /.test(f.text) &&
        (countSlowResponseMentions([f.text]) > 0 ||
          /\b(pick(s)? up|answer|phone|call)/i.test(f.text));
      const service: NeedService | null = rule ? rule.service : slow ? 'ai_assistant' : null;
      return `${f.id}: ${f.text.replace(/\s+/g, ' ')}${service ? ` [service:${service}]` : ''}`;
    })
    .join('\n');
}

export function createAnalyzeNeedsProcessor(deps: WorkerDeps): Processor<'analyze-needs'> {
  return async (job) => {
    const { leadId } = job.data;
    const target = await loadNeedsTarget(deps.db, leadId);
    if (!target) {
      deps.logger.warn({ leadId }, 'analyze-needs: lead not found');
      return;
    }
    const now = deps.now();

    // Live Places data: used for this run only, never stored.
    let details: PlaceDetails | null = null;
    let snippets: PlaceReviewSnippet[] = [];
    if (target.placeId) {
      const ctx = {};
      try {
        details = await deps.integrations.places.details(target.placeId, ctx);
        snippets = await deps.integrations.places.reviews(target.placeId, ctx);
      } catch (err) {
        if (!(err instanceof BudgetExceededError)) throw err;
        details = null;
        snippets = [];
      }
    }
    const reviewCount = details?.userRatingCount ?? null;
    const texts = snippets.map((s) => s.text);
    const hours = details?.regularOpeningHours?.weekdayDescriptions ?? [];
    const scrub = new PlacesScrubber([...texts, ...hours, hours.join('; ')], reviewCount);

    const ruleInput = {
      country: target.country,
      category: target.category,
      placeTypes: target.placeTypes,
      websiteKind: classifyWebsite(target.websiteUrl),
      websiteUrl: target.websiteUrl,
      audit: target.audit,
      reviews: { count: reviewCount, slowResponseMentions: countSlowResponseMentions(texts) },
      locationsCount: target.locationsCount,
      now,
    };
    const rules = runNeedRules(ruleInput);
    const facts = buildFacts(ruleInput, rules, {
      reviewSnippets: texts,
      openingHours: hours.length ? hours.join('; ') : null,
    });

    let llmNeeds: NeedSignal[] = [];
    let dropped: LeadAnalysis['dropped'] = [];
    let analysis: LeadAnalysis = {
      bestAngle: null,
      digitalMaturity: null,
      businessSizeEstimate: null,
      doNotContactReason: null,
      dropped,
      llm: 'failed',
      model: null,
      provider: null,
      promptVersion: null,
      analyzedAt: now.toISOString(),
    };
    try {
      const rendered = renderPrompt(
        loadPrompt('analyze-needs', 1),
        {
          company_label: 'a local business',
          country: target.country,
          category: target.category ?? 'unknown',
        },
        // Facts carry page and review text, so they are fenced as untrusted data.
        { facts: renderFacts(facts, rules), page_text: texts.join('\n---\n') },
      );
      const res = await deps.integrations.llm.run('analyze_needs', rendered, analyzeNeedsV1Schema);
      const v = validateLlmNeeds(res.output, facts);
      dropped = v.dropped;
      const factText = new Map(facts.map((f) => [f.id, f.text]));
      llmNeeds = v.kept.map((n) => {
        let evidence = scrub.stripCount(n.evidence);
        if (scrub.quotes(evidence)) {
          const cited = (n.evidenceRefs ?? [])
            .map((id) => factText.get(id) ?? '')
            .find((t) => t && !scrub.quotes(t));
          evidence = cited ?? FALLBACK_EVIDENCE;
        }
        return { ...n, evidence };
      });
      analysis = {
        bestAngle: scrub.clean(res.output.best_angle || null),
        digitalMaturity: res.output.digital_maturity,
        businessSizeEstimate: res.output.business_size_estimate,
        doNotContactReason: scrub.clean(res.output.do_not_contact_reason),
        dropped,
        llm: 'ok',
        model: res.model,
        provider: res.provider,
        promptVersion: res.promptVersion,
        analyzedAt: now.toISOString(),
      };
    } catch (err) {
      if (err instanceof LlmRateLimitedError) throw err;
      deps.logger.warn({ leadId, err: (err as Error).name }, 'analyze-needs: LLM unavailable');
    }

    const merged = mergeNeeds([...rules, ...llmNeeds]);
    const status = needsStatus(merged);
    await saveNeeds(deps.db, {
      leadId,
      companyId: target.companyId,
      needs: merged,
      status,
      analysis,
      sizeBand: sizeBandFrom(reviewCount, analysis.businessSizeEstimate),
    });
    await recordActivity(deps.db, {
      leadId,
      actor: analysis.llm === 'ok' ? 'llm' : 'system',
      type: 'needs.analyzed',
      payload: { status, needs: merged.length, llm: analysis.llm, dropped: dropped.length },
    });
    if (analysis.doNotContactReason) {
      await recordActivity(deps.db, {
        leadId,
        actor: 'llm',
        type: 'note',
        payload: { flag: 'do_not_contact', reason: analysis.doNotContactReason },
      });
    }
    await deps.enqueue('score', 'lead', { leadId, trigger: 'needs_analyzed' });
  };
}
