import {
  DELIVERABILITY,
  mailboxDeliverability,
  markWarnedToday,
  pauseMailbox,
} from '@leadgen/db/repo/maintenance';
import type { Processor, WorkerDeps } from '../../deps';

const pct = (r: number, digits: number) => `${(r * 100).toFixed(digits)}%`;

/**
 * Hourly: pauses a mailbox at >= 5% hard bounces or >= 0.3% complaints over 7 days (with at
 * least 20 sends) and notifies once; warns (once per mailbox per day) from 2% / 0.1%.
 * Unpausing is a human action (Compliance -> Sending limits).
 */
export function createDeliverabilityHandler(deps: WorkerDeps): Processor<'maintenance'> {
  const D = DELIVERABILITY;
  return async () => {
    const now = deps.now();
    const link = `${deps.config.dashboardUrl.replace(/\/+$/, '')}/compliance`;
    let paused = 0;
    let warned = 0;
    for (const m of await mailboxDeliverability(deps.db, now)) {
      if (m.sends < D.minSends) continue;
      const bounce = m.hardBounces / m.sends;
      const complaint = m.complaints / m.sends;
      if (!m.paused && (bounce >= D.pauseBounce || complaint >= D.pauseComplaint)) {
        const reason =
          bounce >= D.pauseBounce
            ? `Paused automatically: bounce rate ${pct(bounce, 1)} over ${D.windowDays} days`
            : `Paused automatically: complaint rate ${pct(complaint, 2)} over ${D.windowDays} days`;
        await pauseMailbox(deps.db, m.id, reason);
        await deps.integrations.notifier.notify({
          title: `Mailbox ${m.id} paused`,
          text: reason,
          url: link,
        });
        paused++;
      } else if (!m.paused && (bounce >= D.warnBounce || complaint >= D.warnComplaint)) {
        if (await markWarnedToday(deps.db, m.id, now)) {
          await deps.integrations.notifier.notify({
            title: `Deliverability warning: mailbox ${m.id}`,
            text: `Hard bounces ${pct(bounce, 1)}, complaints ${pct(complaint, 2)} over ${D.windowDays} days (${m.sends} sends). Pauses at ${pct(D.pauseBounce, 0)} / ${pct(D.pauseComplaint, 1)}.`,
            url: link,
          });
          warned++;
        }
      }
    }
    deps.logger.info(
      { queue: 'maintenance', job: 'deliverability', paused, warned },
      'deliverability checked',
    );
  };
}
