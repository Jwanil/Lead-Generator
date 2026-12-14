import type { Queue } from 'bullmq';
import type { JobNames, QueueName } from '@leadgen/integrations';
import { JOB_RETENTION } from '@leadgen/integrations';

export { JOB_RETENTION };

export const HEARTBEAT_EVERY_MS = 60_000;

export async function scheduleHeartbeat(queue: Queue, everyMs = HEARTBEAT_EVERY_MS): Promise<void> {
  await queue.upsertJobScheduler(
    'heartbeat',
    { every: everyMs },
    { name: 'heartbeat', opts: { ...JOB_RETENTION } },
  );
}

export const MAILBOX_POLL_EVERY_MS = 240_000;
export const FOLLOW_UP_SCAN_EVERY_MS = 900_000;
export const CALENDAR_POLL_EVERY_MS = 300_000;

type Repeat = { every: number } | { pattern: string };

export interface ScheduleEntry<Q extends QueueName = QueueName> {
  /** Scheduler id (dots, never colons). */
  id: string;
  queue: Q;
  name: JobNames[Q];
  repeat: Repeat;
  data: Record<string, unknown>;
}

/**
 * Repeatable jobs. Cron patterns use the process TZ (scripts/start.sh passes the host's zone).
 * One `poll.<mailboxId>` scheduler per mailbox row at start-up.
 */
export function repeatableSchedules(mailboxIds: string[]): ScheduleEntry[] {
  return [
    ...mailboxIds.map((mailboxId): ScheduleEntry<'ingest-reply'> => ({
      id: `poll.${mailboxId}`,
      queue: 'ingest-reply',
      name: 'poll',
      repeat: { every: MAILBOX_POLL_EVERY_MS },
      data: { mailboxId },
    })),
    {
      id: 'follow-up.scan',
      queue: 'follow-up',
      name: 'scan',
      repeat: { every: FOLLOW_UP_SCAN_EVERY_MS },
      data: {},
    },
    {
      id: 'calendar.poll',
      queue: 'calendar',
      name: 'poll',
      repeat: { every: CALENDAR_POLL_EVERY_MS },
      data: {},
    },
    {
      id: 'maintenance.retention',
      queue: 'maintenance',
      name: 'retention',
      repeat: { pattern: '30 2 * * *' },
      data: {},
    },
    {
      id: 'maintenance.export-cleanup',
      queue: 'maintenance',
      name: 'export-cleanup',
      repeat: { pattern: '0 3 * * *' },
      data: {},
    },
    {
      id: 'maintenance.places-refresh',
      queue: 'maintenance',
      name: 'places-refresh',
      repeat: { pattern: '0 4 * * *' },
      data: {},
    },
    {
      id: 'maintenance.deliverability',
      queue: 'maintenance',
      name: 'deliverability',
      repeat: { pattern: '5 * * * *' },
      data: {},
    },
    {
      // Re-enqueues approved drafts with no pending send job (processors/maintenance/send-sweep).
      id: 'maintenance.send-sweep',
      queue: 'maintenance',
      name: 'send-sweep',
      repeat: { pattern: '20 * * * *' },
      data: {},
    },
    {
      id: 'learning.train-model',
      queue: 'learning',
      name: 'train-model',
      repeat: { pattern: '0 5 * * 0' },
      data: {},
    },
    {
      id: 'learning.rejection-summary',
      queue: 'learning',
      name: 'rejection-summary',
      repeat: { pattern: '0 6 * * 1' },
      data: {},
    },
    {
      id: 'learning.ab-report',
      queue: 'learning',
      name: 'ab-report',
      repeat: { pattern: '15 6 * * 1' },
      data: {},
    },
  ];
}

/** Upserts every repeatable scheduler (idempotent across restarts). */
export async function scheduleRepeatables(
  queueFor: (name: QueueName) => Queue,
  mailboxIds: string[],
): Promise<void> {
  for (const s of repeatableSchedules(mailboxIds)) {
    await queueFor(s.queue).upsertJobScheduler(s.id, s.repeat, {
      name: s.name,
      data: s.data,
      opts: { ...JOB_RETENTION },
    });
  }
}
