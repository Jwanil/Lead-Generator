import { REJECTION_REASONS } from '@leadgen/core/domain';
import { abSummary, isoWeekStart, rejectionSummary } from '@leadgen/core/learning';
import {
  armStats,
  rejectionsBetween,
  runningExperiments,
  upsertWeeklyReport,
} from '@leadgen/db/repo/learning-reports';
import type { Processor, WorkerDeps } from '../../deps';

/** Reports are weekly in the operator's zone (the dashboard's default: India). */
export const REPORT_TZ = 'Asia/Kolkata';
const DAY_MS = 86_400_000;

/** The instant a local calendar day (YYYY-MM-DD) starts in `tz`. */
function startOfLocalDay(day: string, tz: string): Date {
  const guess = Date.parse(`${day}T00:00:00Z`);
  const local = (t: number) => {
    const p = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(new Date(t));
    const g = (k: string) => Number(p.find((x) => x.type === k)!.value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
  };
  const offset = local(guess) - guess;
  return new Date(guess - offset);
}

/** Handles `rejection-summary` and `ab-report` (see ./index.ts). Both are safe to re-run. */
export function createWeeklyReportsHandler(deps: WorkerDeps): Processor<'learning'> {
  return async (job) => {
    const now = deps.now();
    if (job.name === 'rejection-summary') {
      // The week that just ended: Monday 00:00 to the next Monday 00:00 in REPORT_TZ.
      const thisWeek = isoWeekStart(now, REPORT_TZ);
      const periodStart = isoWeekStart(new Date(now.getTime() - 7 * DAY_MS), REPORT_TZ);
      const from = startOfLocalDay(periodStart, REPORT_TZ);
      const to = startOfLocalDay(thisWeek, REPORT_TZ);
      const summary = rejectionSummary(await rejectionsBetween(deps.db, from, to));
      await upsertWeeklyReport(deps.db, 'rejection_summary', periodStart, summary);
      const top = REJECTION_REASONS.map((r) => [r, summary.byReason[r]] as const)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])[0];
      const text = top
        ? `${summary.total} drafts rejected last week; top reason: ${top[0].replaceAll('_', ' ')} (${top[1]})`
        : 'No drafts rejected last week';
      await deps.integrations.notifier.notify({
        title: 'Weekly rejection summary',
        text,
        url: `${deps.config.dashboardUrl.replace(/\/+$/, '')}/analytics/learning`,
      });
      deps.logger.info({ periodStart, total: summary.total }, 'rejection summary written');
      return;
    }
    if (job.name === 'ab-report') {
      const periodStart = isoWeekStart(now, REPORT_TZ);
      for (const exp of await runningExperiments(deps.db)) {
        const stats = await armStats(deps.db, exp.key, now);
        // Arms with no sends yet still appear, so the table shows every arm.
        const arms = exp.arms.map(
          (arm) =>
            stats.find((s) => s.arm === arm) ?? { arm, sends: 0, replies: 0, positiveReplies: 0 },
        );
        const summary = abSummary(arms);
        const kind = exp.promptName === 'draft' ? 'ab_report' : `ab_report.${exp.promptName}`;
        await upsertWeeklyReport(deps.db, kind, periodStart, {
          experimentKey: exp.key,
          promptName: exp.promptName,
          ...summary,
        });
        deps.logger.info({ experiment: exp.key, status: summary.status }, 'ab report written');
      }
      return;
    }
  };
}
