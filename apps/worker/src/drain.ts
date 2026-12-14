import { pathToFileURL } from 'node:url';
import { Queue } from 'bullmq';
import {
  QUEUE_NAMES,
  createRedisConnection,
  loadIntegrationEnv,
  type QueueName,
} from '@leadgen/integrations';
import { createWorkerDeps } from './deps';
import { buildRegistry, startWorkers } from './registry';

// `pnpm --filter @leadgen/worker drain`: run every queue's worker until nothing is waiting,
// active or prioritized, then exit 0 (1 on timeout). For e2e tests and local runs: it never
// schedules repeatable jobs, and delayed jobs are reported but not awaited.

export interface QueueTotals {
  waiting: number;
  active: number;
  prioritized: number;
  delayed: number;
  failed: number;
}

export interface IdleResult {
  ok: boolean;
  polls: number;
  last: QueueTotals;
}

/**
 * Polls `totals()` every `pollMs` until `waiting + active + prioritized === 0` on two polls in
 * a row (ok), or until `timeoutMs` passes (not ok).
 */
export async function waitForIdle(
  totals: () => Promise<QueueTotals>,
  o: {
    timeoutMs: number;
    pollMs?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<IdleResult> {
  const pollMs = o.pollMs ?? 250;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = now() + o.timeoutMs;
  let idleStreak = 0;
  let polls = 0;
  for (;;) {
    const last = await totals();
    polls++;
    idleStreak = last.waiting + last.active + last.prioritized === 0 ? idleStreak + 1 : 0;
    if (idleStreak >= 2) return { ok: true, polls, last };
    if (now() >= deadline) return { ok: false, polls, last };
    await sleep(pollMs);
  }
}

export async function runUntilIdle(
  o: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<IdleResult> {
  const env = o.env ?? process.env;
  const deps = await createWorkerDeps(env);
  const ie = loadIntegrationEnv(env);
  const connection = createRedisConnection(env.REDIS_URL ?? 'redis://127.0.0.1:6379');
  const workers = startWorkers(
    deps,
    buildRegistry({
      llmProvider: ie.LLM_PROVIDER,
      llmBatchSize: ie.LLM_BATCH_SIZE,
      llmBatchIntervalMs: ie.LLM_BATCH_INTERVAL_MS,
    }),
    connection,
  );
  const queues = QUEUE_NAMES.map((name: QueueName) => new Queue(name, { connection: deps.redis }));
  try {
    return await waitForIdle(
      async () => {
        const t: QueueTotals = { waiting: 0, active: 0, prioritized: 0, delayed: 0, failed: 0 };
        for (const q of queues) {
          const c = await q.getJobCounts('waiting', 'active', 'prioritized', 'delayed', 'failed');
          t.waiting += c.waiting ?? 0;
          t.active += c.active ?? 0;
          t.prioritized += c.prioritized ?? 0;
          t.delayed += c.delayed ?? 0;
          t.failed += c.failed ?? 0;
        }
        return t;
      },
      { timeoutMs: o.timeoutMs ?? 60_000 },
    );
  } finally {
    await Promise.all(workers.map((w) => w.close()));
    await Promise.all(queues.map((q) => q.close()));
    await connection.quit();
    await deps.close();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const timeoutMs = Number(process.env.DRAIN_TIMEOUT_MS ?? 60_000);
  const r = await runUntilIdle({ timeoutMs });
  const summary = { idle: r.ok, polls: r.polls, ...r.last };
  console.log(`drain ${r.ok ? 'idle' : 'timed out'} ${JSON.stringify(summary)}`);
  process.exit(r.ok ? 0 : 1);
}
