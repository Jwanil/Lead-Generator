import { join } from 'node:path';
import { HEARTBEAT_KEY, QUEUE_NAMES, type QueueName } from '@leadgen/integrations';

export const HEARTBEAT_STALE_MS = 3 * 60_000;
export const BACKUP_STALE_MS = 36 * 3_600_000;
export const DEFAULT_TIMEOUT_MS = 2_000;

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

export interface MailboxHealth {
  id: string;
  country: string;
  provider: string;
  paused: boolean;
  pausedReason: string | null;
  /** ISO time of the last inbound poll; null when it has never polled. */
  lastPolledAt: string | null;
}

export interface SystemHealthDeps {
  /** Per-queue BullMQ job counts. */
  getQueueCounts: (name: QueueName) => Promise<QueueCounts>;
  /** Sum of units and cost per provider for calls at or after `since`. */
  getApiUsageSince: (since: Date) => Promise<ApiUsageRow[]>;
  redis: { get: (key: string) => Promise<string | null> };
  /** Returns file text, or null when the file does not exist. */
  readFile: (path: string) => Promise<string | null>;
  /** Every mailbox row (provider, paused state, last poll). Optional: without it the card is empty. */
  getMailboxes?: () => Promise<
    {
      id: string;
      country: string;
      provider: string;
      paused: boolean;
      pausedReason: string | null;
      lastPolledAt: Date | null;
    }[]
  >;
  now: () => Date;
  dataDir: string;
  logger: { warn: (obj: object, msg: string) => void };
  /** Max wait for Redis/Postgres calls before they count as failed. Default 2000. */
  timeoutMs?: number;
}

export interface HeartbeatStatus {
  at: string | null;
  stale: boolean;
}

export interface BackupStatus {
  at: string | null;
  file: string | null;
  bytes: number | null;
  /** Absolute directory the backup was written to (BACKUP_DIR); null if not recorded. */
  dir: string | null;
  stale: boolean;
}

export interface SystemHealth {
  generatedAt: string;
  queues: { name: QueueName; counts: QueueCounts }[];
  /** Null when Redis/BullMQ could not be queried. */
  queuesError: boolean;
  apiUsage: ApiUsageRow[];
  /** True when API usage could not be read from Postgres. */
  apiUsageError: boolean;
  mailbox: {
    configured: boolean;
    mailboxes: MailboxHealth[];
    /** True when mailboxes could not be read from Postgres. */
    error: boolean;
  };
  backup: BackupStatus;
  heartbeat: HeartbeatStatus;
}

const ZERO: QueueCounts = { waiting: 0, active: 0, failed: 0, delayed: 0 };

/** Midnight at the start of today in the server's time zone (TZ; start.sh sets the host's). */
export function localMidnight(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Rejects if `p` does not settle in time. Needed because the shared ioredis
 * connection uses maxRetriesPerRequest: null (BullMQ requires it), so commands
 * queue forever while Redis is down instead of failing.
 */
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

function parseIso(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function readHeartbeat(deps: SystemHealthDeps, now: Date): Promise<HeartbeatStatus> {
  try {
    const raw = await withTimeout(
      deps.redis.get(HEARTBEAT_KEY),
      deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      'redis get',
    );
    if (!raw) return { at: null, stale: true };
    const at = parseIso((JSON.parse(raw) as { at?: unknown }).at);
    if (!at) return { at: null, stale: true };
    return { at: at.toISOString(), stale: now.getTime() - at.getTime() > HEARTBEAT_STALE_MS };
  } catch (err) {
    deps.logger.warn({ err }, 'could not read worker heartbeat');
    return { at: null, stale: true };
  }
}

/** scripts/backup.sh writes it here whatever BACKUP_DIR is; `dir` says where the backup went. */
async function readBackup(deps: SystemHealthDeps, now: Date): Promise<BackupStatus> {
  const none: BackupStatus = { at: null, file: null, bytes: null, dir: null, stale: false };
  try {
    const raw = await deps.readFile(join(deps.dataDir, 'backups', 'last-backup.json'));
    if (raw === null) return none;
    const parsed = JSON.parse(raw) as {
      at?: unknown;
      file?: unknown;
      bytes?: unknown;
      dir?: unknown;
    };
    const at = parseIso(parsed.at);
    if (!at || typeof parsed.file !== 'string' || typeof parsed.bytes !== 'number') {
      throw new Error('last-backup.json does not match { at, file, bytes }');
    }
    return {
      at: at.toISOString(),
      file: parsed.file,
      bytes: parsed.bytes,
      dir: typeof parsed.dir === 'string' ? parsed.dir : null,
      stale: now.getTime() - at.getTime() > BACKUP_STALE_MS,
    };
  } catch (err) {
    deps.logger.warn({ err }, 'ignoring unreadable last-backup.json');
    return none;
  }
}

export async function getSystemHealth(deps: SystemHealthDeps): Promise<SystemHealth> {
  const now = deps.now();

  const queueResults = await Promise.allSettled(
    QUEUE_NAMES.map((n) =>
      withTimeout(
        deps.getQueueCounts(n),
        deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        `queue counts ${n}`,
      ),
    ),
  );
  let queuesError = false;
  const queues = QUEUE_NAMES.map((name, i) => {
    const r = queueResults[i]!;
    if (r.status === 'fulfilled') return { name, counts: r.value };
    queuesError = true;
    deps.logger.warn({ err: r.reason, queue: name }, 'could not read queue counts');
    return { name, counts: ZERO };
  });

  const readApiUsage = async (): Promise<{ rows: ApiUsageRow[]; error: boolean }> => {
    try {
      const rows = await withTimeout(
        deps.getApiUsageSince(localMidnight(now)),
        deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        'api usage query',
      );
      return { rows, error: false };
    } catch (err) {
      deps.logger.warn({ err }, 'could not read API usage');
      return { rows: [], error: true };
    }
  };

  const readMailboxes = async (): Promise<SystemHealth['mailbox']> => {
    if (!deps.getMailboxes) return { configured: false, mailboxes: [], error: false };
    try {
      const rows = await withTimeout(
        deps.getMailboxes(),
        deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        'mailbox query',
      );
      const mailboxes = rows.map((m) => ({
        id: m.id,
        country: m.country,
        provider: m.provider,
        paused: m.paused,
        pausedReason: m.pausedReason,
        lastPolledAt: m.lastPolledAt ? m.lastPolledAt.toISOString() : null,
      }));
      return { configured: mailboxes.length > 0, mailboxes, error: false };
    } catch (err) {
      deps.logger.warn({ err }, 'could not read mailboxes');
      return { configured: false, mailboxes: [], error: true };
    }
  };

  const [usage, mailbox, heartbeat, backup] = await Promise.all([
    readApiUsage(),
    readMailboxes(),
    readHeartbeat(deps, now),
    readBackup(deps, now),
  ]);

  return {
    generatedAt: now.toISOString(),
    queues,
    queuesError,
    apiUsage: usage.rows,
    apiUsageError: usage.error,
    mailbox,
    backup,
    heartbeat,
  };
}
