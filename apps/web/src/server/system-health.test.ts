import { describe, expect, it, vi } from 'vitest';
import { HEARTBEAT_KEY, QUEUE_NAMES } from '@leadgen/integrations';
import { getSystemHealth, localMidnight, type SystemHealthDeps } from './system-health';

const NOW = new Date('2026-06-15T12:00:00.000Z');

function makeDeps(overrides: Partial<SystemHealthDeps> = {}): SystemHealthDeps {
  return {
    getQueueCounts: async () => ({ waiting: 0, active: 0, failed: 0, delayed: 0 }),
    getApiUsageSince: async () => [],
    redis: { get: async () => null },
    readFile: async () => null,
    now: () => NOW,
    dataDir: '/data',
    logger: { warn: vi.fn() },
    ...overrides,
  };
}

describe('getSystemHealth', () => {
  it('reports the empty state', async () => {
    const h = await getSystemHealth(makeDeps());
    expect(h.queues.map((q) => q.name)).toEqual([...QUEUE_NAMES]);
    expect(h.queuesError).toBe(false);
    expect(h.apiUsage).toEqual([]);
    expect(h.apiUsageError).toBe(false);
    expect(h.mailbox).toEqual({ configured: false, mailboxes: [], error: false });
    expect(h.backup).toEqual({ at: null, file: null, bytes: null, dir: null, stale: false });
    expect(h.heartbeat).toEqual({ at: null, stale: true });
  });

  it('passes local midnight and returns usage rows', async () => {
    const getApiUsageSince = vi.fn(async () => [{ provider: 'places', units: 3, costUsd: 0.1 }]);
    const h = await getSystemHealth(makeDeps({ getApiUsageSince }));
    expect(getApiUsageSince).toHaveBeenCalledWith(localMidnight(NOW));
    expect(h.apiUsage).toEqual([{ provider: 'places', units: 3, costUsd: 0.1 }]);
  });

  it('flags a backup older than 36 hours as stale', async () => {
    const at = new Date(NOW.getTime() - 37 * 3_600_000).toISOString();
    const readFile = vi.fn(async () => JSON.stringify({ at, file: 'b.sql.gz', bytes: 10 }));
    const h = await getSystemHealth(makeDeps({ readFile }));
    expect(readFile).toHaveBeenCalledWith('/data/backups/last-backup.json');
    expect(h.backup).toEqual({ at, file: 'b.sql.gz', bytes: 10, dir: null, stale: true });
  });

  it('reports the backup directory, which may be outside DATA_DIR', async () => {
    const at = new Date(NOW.getTime() - 3_600_000).toISOString();
    const readFile = vi.fn(async () =>
      JSON.stringify({ at, file: 'b.dump.enc', bytes: 10, dir: '/Volumes/Backup/leadgen' }),
    );
    const h = await getSystemHealth(makeDeps({ readFile }));
    expect(readFile).toHaveBeenCalledWith('/data/backups/last-backup.json');
    expect(h.backup.dir).toBe('/Volumes/Backup/leadgen');
  });

  it('treats a recent backup as fresh', async () => {
    const at = new Date(NOW.getTime() - 3_600_000).toISOString();
    const readFile = async () => JSON.stringify({ at, file: 'b.sql.gz', bytes: 10 });
    expect((await getSystemHealth(makeDeps({ readFile }))).backup.stale).toBe(false);
  });

  it('treats malformed backup JSON as no backup and logs a warning', async () => {
    const logger = { warn: vi.fn() };
    const h = await getSystemHealth(makeDeps({ readFile: async () => '{nope', logger }));
    expect(h.backup.at).toBeNull();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('flags a heartbeat older than 3 minutes as stale', async () => {
    const at = new Date(NOW.getTime() - 4 * 60_000).toISOString();
    const get = vi.fn(async () => JSON.stringify({ at }));
    const h = await getSystemHealth(makeDeps({ redis: { get } }));
    expect(get).toHaveBeenCalledWith(HEARTBEAT_KEY);
    expect(h.heartbeat).toEqual({ at, stale: true });
  });

  it('treats a recent heartbeat as fresh', async () => {
    const at = new Date(NOW.getTime() - 30_000).toISOString();
    const h = await getSystemHealth(
      makeDeps({ redis: { get: async () => JSON.stringify({ at }) } }),
    );
    expect(h.heartbeat).toEqual({ at, stale: false });
  });

  it('survives queue and redis failures', async () => {
    const logger = { warn: vi.fn() };
    const h = await getSystemHealth(
      makeDeps({
        logger,
        getQueueCounts: async () => {
          throw new Error('down');
        },
        redis: {
          get: async () => {
            throw new Error('down');
          },
        },
      }),
    );
    expect(h.queuesError).toBe(true);
    expect(h.heartbeat.stale).toBe(true);
  });

  describe('hung dependencies', () => {
    const never = () => new Promise<never>(() => {});

    it('degrades when queue counts and the heartbeat read never settle', async () => {
      const logger = { warn: vi.fn() };
      const h = await getSystemHealth(
        makeDeps({ getQueueCounts: never, redis: { get: never }, logger, timeoutMs: 20 }),
      );
      expect(h.queuesError).toBe(true);
      expect(h.heartbeat).toEqual({ at: null, stale: true });
      expect(logger.warn).toHaveBeenCalled();
    });

    it('degrades when the API usage query never settles', async () => {
      const h = await getSystemHealth(makeDeps({ getApiUsageSince: never, timeoutMs: 20 }));
      expect(h.apiUsageError).toBe(true);
      expect(h.apiUsage).toEqual([]);
    });
  });

  it('flags an API usage error and logs when the query rejects', async () => {
    const logger = { warn: vi.fn() };
    const getApiUsageSince = async () => {
      throw new Error('connection refused');
    };
    const h = await getSystemHealth(makeDeps({ getApiUsageSince, logger }));
    expect(h.apiUsageError).toBe(true);
    expect(h.apiUsage).toEqual([]);
    expect(h.queuesError).toBe(false);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('lists each mailbox with provider, paused state and last poll (IN and US)', async () => {
    const polled = new Date(NOW.getTime() - 120_000);
    const getMailboxes = async () => [
      {
        id: 'in',
        country: 'IN',
        provider: 'gmail',
        paused: false,
        pausedReason: null,
        lastPolledAt: polled,
      },
      {
        id: 'us',
        country: 'US',
        provider: 'zoho',
        paused: true,
        pausedReason: 'bounce rate',
        lastPolledAt: null,
      },
    ];
    const h = await getSystemHealth(makeDeps({ getMailboxes }));
    expect(h.mailbox.configured).toBe(true);
    expect(h.mailbox.mailboxes).toEqual([
      {
        id: 'in',
        country: 'IN',
        provider: 'gmail',
        paused: false,
        pausedReason: null,
        lastPolledAt: polled.toISOString(),
      },
      {
        id: 'us',
        country: 'US',
        provider: 'zoho',
        paused: true,
        pausedReason: 'bounce rate',
        lastPolledAt: null,
      },
    ]);
  });

  it('flags a mailbox query failure without failing the whole report', async () => {
    const warn = vi.fn();
    const getMailboxes = async () => {
      throw new Error('db down');
    };
    const h = await getSystemHealth(makeDeps({ getMailboxes, logger: { warn } }));
    expect(h.mailbox).toEqual({ configured: false, mailboxes: [], error: true });
    expect(warn).toHaveBeenCalled();
    expect(h.heartbeat.stale).toBe(true);
  });
});

describe('getSystemHealth with the real mailbox query', () => {
  it('reports mailboxes read through mailboxStatus (the runtime wiring), IN and US', async () => {
    const { createTestDb, insertMailbox, resetData } = await import('@leadgen/db/testing');
    const { mailboxStatus } = await import('@leadgen/db/repo/settings-admin');
    const { WEB_TEST_DB } = await import('./trpc/test-utils');
    const { db, pool } = createTestDb(WEB_TEST_DB);
    try {
      await resetData(db);
      await insertMailbox(db, { id: 'box-in', country: 'IN', provider: 'fake' });
      await insertMailbox(db, {
        id: 'box-us',
        country: 'US',
        provider: 'fake',
        paused: true,
        pausedReason: 'bounce rate',
      });
      const h = await getSystemHealth(makeDeps({ getMailboxes: () => mailboxStatus(db) }));
      expect(h.mailbox.configured).toBe(true);
      expect(h.mailbox.mailboxes.map((m) => [m.id, m.country, m.paused, m.pausedReason])).toEqual(
        expect.arrayContaining([
          ['box-in', 'IN', false, null],
          ['box-us', 'US', true, 'bounce rate'],
        ]),
      );
    } finally {
      await pool.end();
    }
  });
});
