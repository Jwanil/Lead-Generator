import { isValidTimeZone, localParts } from '@leadgen/core/compliance';
import { ACTIVITY_TYPES } from '@leadgen/core/domain';
import { followUpDue, sequenceExhaustedAt } from '@leadgen/core/drafting';
import { recordActivity } from '@leadgen/db/repo/activity';
import { loadPolicy } from '@leadgen/db/repo/compliance';
import { clearNextAction, followUpCandidates, notNowDue } from '@leadgen/db/repo/drafts';
import { holidaySet } from '@leadgen/db/repo/holidays';
import { jobIds } from '@leadgen/integrations';
import type { Processor, WorkerDeps } from '../deps';

const DAY_MS = 86_400_000;
/** Holidays to load past the first touch: ten business days plus five is well inside this. */
const HOLIDAY_SPAN_DAYS = 90;

const yyyymmdd = (d: Date) => d.toISOString().slice(0, 10).replaceAll('-', '');

/**
 * Scans for sequence work. It never drafts or sends: it queues `draft` jobs (jobId-deduped, and
 * the draft processor skips a follow-up that already exists), records an exhausted sequence
 * once, and wakes "not now" replies when their date arrives. A due time counts as reached
 * on its local calendar date in the recipient's zone; send windows are enforced at send time.
 */
export function createFollowUpProcessor(deps: WorkerDeps): Processor<'follow-up'> {
  return async () => {
    const { db } = deps;
    const now = deps.now();

    for (const c of await followUpCandidates(db, now)) {
      if (!isValidTimeZone(c.timezone)) continue;
      const tz = c.timezone;
      const policy = await loadPolicy(db, c.country);
      if (!policy || policy.sendDays.length === 0) continue;
      const from = localParts(c.firstTouchSentAt, tz).isoDate;
      const to = new Date(Date.parse(`${from}T00:00:00Z`) + HOLIDAY_SPAN_DAYS * DAY_MS)
        .toISOString()
        .slice(0, 10);
      const holidays = await holidaySet(db, c.country, from, to);
      const today = localParts(now, tz).isoDate;
      const reached = (due: Date) => localParts(due, tz).isoDate <= today;

      const sent1 = c.followUpsSent.find((f) => f.n === 1);
      const sent2 = c.followUpsSent.find((f) => f.n === 2);
      const next: 1 | 2 | null = !sent1 ? 1 : !sent2 ? 2 : null;
      if (next) {
        const due = followUpDue(c.firstTouchSentAt, next, tz, policy.sendDays, holidays);
        if (reached(due)) {
          await deps.enqueue(
            'draft',
            'create',
            { leadId: c.leadId, kind: 'follow_up', followUpNumber: next, reason: 'sequence' },
            { jobId: jobIds.followUp(c.leadId, next) },
          );
        }
      } else if (!c.exhaustedRecorded && sent2) {
        const end = sequenceExhaustedAt(sent2.sentAt, tz, policy.sendDays, holidays);
        if (reached(end)) {
          await recordActivity(db, {
            leadId: c.leadId,
            actor: 'system',
            type: ACTIVITY_TYPES.sequenceExhausted,
          });
          await deps.enqueue('score', 'lead', { leadId: c.leadId, trigger: 'sequence_exhausted' });
        }
      }
    }

    for (const n of await notNowDue(db, now)) {
      await deps.enqueue(
        'draft',
        'create',
        {
          leadId: n.leadId,
          kind: 'reply',
          reason: 'not_now_date',
          inReplyToMessageId: n.inboundMessageId,
        },
        { jobId: `draft.notnow.${n.leadId}.${yyyymmdd(now)}` },
      );
      await clearNextAction(db, n.leadId);
    }
  };
}
