import { sweepableApprovedDrafts } from '@leadgen/db/repo/send';
import { jobIds } from '@leadgen/integrations';
import type { Processor, WorkerDeps } from '../../deps';

/**
 * Hourly, and on demand when the web app lifts an operational block (kill switch off, mailbox
 * unpaused, campaign resumed): re-enqueues `send` for every `approved` draft that has no send
 * job waiting, delayed or running. Without it a draft the gate blocked for a reason that does
 * not clear with time (kill switch, paused mailbox or campaign, missing mailer or company
 * details, mailer errors after 3 attempts), or whose post-approval enqueue failed, would stay
 * `approved` forever (final review I1).
 *
 * Safe to run any time: it only enqueues; the send processor locks the draft, re-runs the
 * whole gate (assertSendable) and ignores drafts that are already `sending` or `sent`. Drafts
 * in `sending` are never selected (an admin resolves those). Job ids carry the sweep minute
 * (`send.<draftId>.sweep<YYYYMMDDHHmm>`), so BullMQ accepts each new sweep's job.
 */
export function createSendSweepHandler(deps: WorkerDeps): Processor<'maintenance'> {
  return async (job) => {
    const now = deps.now();
    const [ids, pending] = await Promise.all([
      sweepableApprovedDrafts(deps.db),
      deps.pendingSendDraftIds(),
    ]);
    let enqueued = 0;
    for (const draftId of ids) {
      if (pending.has(draftId)) continue;
      await deps.enqueue('send', 'draft', { draftId }, { jobId: jobIds.sendSweep(draftId, now) });
      enqueued++;
    }
    deps.logger.info(
      {
        queue: 'maintenance',
        job: 'send-sweep',
        trigger: job.data.trigger ?? 'schedule',
        approved: ids.length,
        enqueued,
      },
      'send sweep done',
    );
  };
}
