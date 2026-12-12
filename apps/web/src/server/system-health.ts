import { join } from 'node:path';
import { HEARTBEAT_KEY, QUEUE_NAMES, type QueueName } from '@leadgen/integrations';

export const HEARTBEAT_STALE_MS = 3 * 60_000;
export const BACKUP_STALE_MS = 36 * 3_600_000;

export interface QueueCounts {
  waiting: number;
  active: number;
  failed: number;
  delayed: number;
}

export interface ApiUsageRow {
  provider: string;
  units: number;
  costUsd: number;
}

export interface SystemHealthDeps {
  /** Per-queue BullMQ job counts. */
  getQueueCounts: (name: QueueName) => Promise<QueueCounts>;
  /** Sum of units and cost per provider for calls at or after `since`. */
  getApiUsageSince: (since: Date) => Promise<ApiUsageRow[]>;
  redis: { get: (key: string) => Promise<string | null> };
  /** Returns file text, or null when the file does not exist. */
  readFile: (path: string) => Promise<string | null>;
  now: () => Date;
  dataDir: string;
  logger: { warn: (obj: object, msg: string) => void };
}

export interface HeartbeatStatus {
  at: string | null;
  stale: boolean;
}

export interface BackupStatus {
  at: string | null;
  file: string | null;
  bytes: number | null;
  stale: boolean;
}

export interface SystemHealth {
  generatedAt: string;
  queues: { name: QueueName; counts: QueueCounts }[];
  /** Null when Redis/BullMQ could not be queried. */
  queuesError: boolean;
  apiUsage: ApiUsageRow[];
  mailbox: { configured: false };
  backup: BackupStatus;
  heartbeat: HeartbeatStatus;
}

const ZERO: QueueCounts = { waiting: 0, active: 0, failed: 0, delayed: 0 };

/** Midnight at the start of today in the server's local time zone. */
export function localMidnight(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

function parseIso(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function readHeartbeat(deps: SystemHealthDeps, now: Date): Promise<HeartbeatStatus> {
  try {
    const raw = await deps.redis.get(HEARTBEAT_KEY);
    if (!raw) return { at: null, stale: true };
    const at = parseIso((JSON.parse(raw) as { at?: unknown }).at);
    if (!at) return { at: null, stale: true };
    return { at: at.toISOString(), stale: now.getTime() - at.getTime() > HEARTBEAT_STALE_MS };
  } catch (err) {
    deps.logger.warn({ err }, 'could not read worker heartbeat');
    return { at: null, stale: true };
  }
}

async function readBackup(deps: SystemHealthDeps, now: Date): Promise<BackupStatus> {
  const none: BackupStatus = { at: null, file: null, bytes: null, stale: false };
  try {
    const raw = await deps.readFile(join(deps.dataDir, 'backups', 'last-backup.json'));
    if (raw === null) return none;
    const parsed = JSON.parse(raw) as { at?: unknown; file?: unknown; bytes?: unknown };
    const at = parseIso(parsed.at);
    if (!at || typeof parsed.file !== 'string' || typeof parsed.bytes !== 'number') {
      throw new Error('last-backup.json does not match { at, file, bytes }');
    }
    return {
      at: at.toISOString(),
      file: parsed.file,
      bytes: parsed.bytes,
      stale: now.getTime() - at.getTime() > BACKUP_STALE_MS,
    };
  } catch (err) {
    deps.logger.warn({ err }, 'ignoring unreadable last-backup.json');
    return none;
  }
}

export async function getSystemHealth(deps: SystemHealthDeps): Promise<SystemHealth> {
  const now = deps.now();

  const queueResults = await Promise.allSettled(QUEUE_NAMES.map((n) => deps.getQueueCounts(n)));
  let queuesError = false;
  const queues = QUEUE_NAMES.map((name, i) => {
    const r = queueResults[i]!;
    if (r.status === 'fulfilled') return { name, counts: r.value };
    queuesError = true;
    deps.logger.warn({ err: r.reason, queue: name }, 'could not read queue counts');
    return { name, counts: ZERO };
  });

  const [apiUsage, heartbeat, backup] = await Promise.all([
    deps.getApiUsageSince(localMidnight(now)),
    readHeartbeat(deps, now),
    readBackup(deps, now),
  ]);

  return {
    generatedAt: now.toISOString(),
    queues,
    queuesError,
    apiUsage,
    mailbox: { configured: false },
    backup,
    heartbeat,
  };
}
