import { ACTIVITY_TYPES } from '@leadgen/core/domain';
import { recordActivity } from '@leadgen/db/repo/activity';
import { notificationLabel, notificationSent } from '@leadgen/db/repo/replies';
import type { Processor, WorkerDeps } from '../deps';

/**
 * Slack (or null notifier) alert for an A-grade reply. The payload carries a label, the
 * grade and the dashboard link only: no email address, no message body, no Places content.
 * Email notifications are deliberately not offered: hard rule 1 allows one outbound path,
 * the gated `send` queue.
 */
export function createNotifyProcessor(deps: WorkerDeps): Processor<'notify'> {
  return async (job) => {
    const { leadId, messageId } = job.data;
    if (await notificationSent(deps.db, leadId, messageId)) return;
    const l = await notificationLabel(deps.db, leadId);
    const parts = [
      l.conversion !== null ? `Conversion score ${l.conversion}` : null,
      l.intent ? `Intent: ${l.intent.replaceAll('_', ' ')}` : null,
    ].filter((p): p is string => p !== null);
    await deps.integrations.notifier.notify({
      title: `${l.grade ?? 'A'}-grade reply: ${l.label}`,
      text: parts.length ? parts.join(' · ') : 'A lead replied.',
      url: `${deps.config.dashboardUrl.replace(/\/+$/, '')}/leads/${leadId}`,
    });
    await recordActivity(deps.db, {
      leadId,
      actor: 'system',
      type: ACTIVITY_TYPES.notificationSent,
      payload: { messageId },
    });
  };
}
