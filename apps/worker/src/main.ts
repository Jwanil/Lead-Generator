import { Queue } from 'bullmq';
import {
  QUEUE_NAMES,
  createRedisConnection,
  loadIntegrationEnv,
  type QueueName,
} from '@leadgen/integrations';
import { createWorkerDeps } from './deps';
import { buildRegistry, startWorkers } from './registry';
import { scheduleHeartbeat, scheduleRepeatables } from './schedule';

const deps = await createWorkerDeps(process.env);
const { logger } = deps;
const env = loadIntegrationEnv(process.env);
const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

// Workers share one connection of their own (BullMQ duplicates it for blocking reads).
const workerConnection = createRedisConnection(redisUrl);
workerConnection.on('error', (err) => logger.error({ err }, 'worker redis error'));

const workers = startWorkers(
  deps,
  buildRegistry({
    llmProvider: env.LLM_PROVIDER,
    llmBatchSize: env.LLM_BATCH_SIZE,
    llmBatchIntervalMs: env.LLM_BATCH_INTERVAL_MS,
  }),
  workerConnection,
);

const queues = new Map<QueueName, Queue>(
  QUEUE_NAMES.map((name) => [name, new Queue(name, { connection: deps.redis })]),
);
await scheduleHeartbeat(queues.get('system')!);
const mailboxIds = [...deps.integrations.pollers.keys()];
await scheduleRepeatables((name) => queues.get(name)!, mailboxIds);
logger.info(
  { redisUrl: redisUrl.replace(/\/\/[^@]*@/, '//'), queues: QUEUE_NAMES.length, mailboxIds },
  'worker started',
);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'shutting down');
  try {
    await Promise.all(workers.map((w) => w.close()));
    await Promise.all([...queues.values()].map((q) => q.close()));
    await workerConnection.quit();
    await deps.close();
  } catch (err) {
    logger.error({ err }, 'error during shutdown');
    process.exitCode = 1;
  }
  process.exit();
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
