// `pnpm learning:train [--dry-run]`: train on closed leads and print model vs rules (Brier,
// ECE, AUC, n). Without --dry-run it also saves the model (active only if it ships) and
// queues rescoring, exactly like the weekly train-model job. --dry-run writes nothing.
import { pathToFileURL } from 'node:url';
import { createDb } from '@leadgen/db';
import type { Metrics } from '@leadgen/core/learning';
import { createWorkerDeps, type WorkerDeps } from '../deps';
import {
  runTraining,
  trainAndCompare,
  type TrainingOutcome,
} from '../processors/learning/train-model';

const f = (n: number) => n.toFixed(4);

export function formatOutcome(o: TrainingOutcome): string {
  if (o.kind === 'insufficient') {
    return `Not enough closed leads to train: ${o.closed} of ${o.needed} needed. Rule scoring stays in use.`;
  }
  const row = (name: string, m: Metrics) =>
    `${name.padEnd(8)}${f(m.brier).padStart(8)}${f(m.ece).padStart(8)}${f(m.auc).padStart(8)}${String(m.n).padStart(6)}`;
  return [
    `Closed leads: ${o.closed} (train ${o.nTrain}, holdout ${o.nHoldout})`,
    `${''.padEnd(8)}${'Brier'.padStart(8)}${'ECE'.padStart(8)}${'AUC'.padStart(8)}${'n'.padStart(6)}`,
    row('model', o.comparison.model),
    row('rules', o.comparison.rules),
    `ship: ${o.comparison.ship ? 'yes (model Brier <= rules Brier - 0.005 and ECE no worse)' : 'no'}`,
  ].join('\n');
}

export async function runCli(
  args: string[],
  io: {
    deps: Pick<WorkerDeps, 'db' | 'now' | 'enqueue' | 'logger'>;
    write: (s: string) => void;
  },
): Promise<number> {
  const dryRun = args.includes('--dry-run');
  if (dryRun) {
    io.write(formatOutcome(await trainAndCompare(io.deps.db)));
    return 0;
  }
  const outcome = await runTraining(io.deps);
  io.write(formatOutcome(outcome));
  if (outcome.kind === 'trained') {
    io.write(outcome.comparison.ship ? 'Saved as the active model.' : 'Saved as rejected.');
  }
  return 0;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--dry-run')) {
    const { db, pool } = createDb(
      process.env.DATABASE_URL ?? 'postgres://leadgen:leadgen@127.0.0.1:5432/leadgen',
    );
    try {
      const noEnqueue = (async () => undefined) as unknown as WorkerDeps['enqueue'];
      process.exitCode = await runCli(args, {
        deps: { db, now: () => new Date(), enqueue: noEnqueue, logger: console as never },
        write: (s) => console.log(s),
      });
    } finally {
      await pool.end();
    }
    return;
  }
  const deps = await createWorkerDeps(process.env);
  try {
    process.exitCode = await runCli(args, { deps, write: (s) => console.log(s) });
  } finally {
    await deps.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
