import { Worker } from 'bullmq';
import { createLogger, createRedisConnection, getQueue } from '@leadgen/integrations';
import { createSystemProcessor } from './processors/system';

const HEARTBEAT_EVERY_MS = 60_000;

// DATABASE_URL is documented in .env.example but not used until a processor needs the DB.
const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
const logger = createLogger('worker');

const connection = createRedisConnection(redisUrl);
const workerConnection = createRedisConnection(redisUrl);
const queue = getQueue('system', connection);
const worker = new Worker('system', createSystemProcessor({ redis: connection, logger }), {
  connection: workerConnection,
});
worker.on('failed', (job, err) => logger.error({ job: job?.name, err }, 'job failed'));
worker.on('error', (err) => logger.error({ err }, 'worker error'));

await queue.upsertJobScheduler('heartbeat', { every: HEARTBEAT_EVERY_MS }, { name: 'heartbeat' });
logger.info({ redisUrl: redisUrl.replace(/\/\/[^@]*@/, '//') }, 'worker started');

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'shutting down');
  try {
    await worker.close();
    await queue.close();
    await Promise.all([connection.quit(), workerConnection.quit()]);
  } catch (err) {
    logger.error({ err }, 'error during shutdown');
    process.exitCode = 1;
  }
  process.exit();
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
