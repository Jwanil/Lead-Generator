import { mergeNeeds } from '@leadgen/core/needs';
import { dealBandText, scoreLead } from '@leadgen/core/scoring';
import { toRuntime } from '@leadgen/core/learning';
import { getActiveScoringConfig } from '@leadgen/db/repo/scoring-config';
import {
  activeConversionModelRow,
  buildScoringInput,
  saveScore,
} from '@leadgen/db/repo/scoring-input';
import { jobIds } from '@leadgen/integrations';
import type { Processor, WorkerDeps } from '../deps';

export function createScoreProcessor(deps: WorkerDeps): Processor<'score'> {
  return async (job) => {
    const { leadId, trigger, messageId } = job.data;
    const built = await buildScoringInput(deps.db, leadId);
    if (!built) {
      deps.logger.warn({ leadId }, 'score: lead not found');
      return;
    }
    const { input, country } = built;
    const { version, config } = await getActiveScoringConfig(deps.db);
    const row = await activeConversionModelRow(deps.db);
    const result = scoreLead(input, config, row ? toRuntime(row) : null);
    const top = mergeNeeds(input.needs)[0];
    const dealBand = top ? dealBandText(config, country, top.service) : null;
    await saveScore(deps.db, { leadId, result, configVersion: version, trigger, dealBand });
    if (trigger === 'reply' && result.grade === 'A' && messageId) {
      await deps.enqueue(
        'notify',
        'a-grade-reply',
        { leadId, messageId },
        { jobId: jobIds.notify(messageId) },
      );
    }
  };
}
