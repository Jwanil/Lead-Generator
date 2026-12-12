import type { Job } from 'bullmq';
import type { Logger } from 'pino';

export const HEARTBEAT_KEY = 'leadgen:worker:heartbeat';

/** The subset of ioredis the processor needs. */
export interface HeartbeatRedis {
  set(key: string, value: string): Promise<unknown>;
}

export interface SystemProcessorDeps {
  redis: HeartbeatRedis;
  logger: Pick<Logger, 'debug' | 'warn'>;
  now?: () => Date;
  key?: string;
}

export function createSystemProcessor({
  redis,
  logger,
  now = () => new Date(),
  key = HEARTBEAT_KEY,
}: SystemProcessorDeps) {
  return async function processSystemJob(job: Pick<Job, 'name'>): Promise<void> {
    switch (job.name) {
      case 'heartbeat': {
        const at = now().toISOString();
        await redis.set(key, JSON.stringify({ at }));
        logger.debug({ at }, 'heartbeat');
        return;
      }
      default:
        logger.warn({ job: job.name }, 'unknown system job');
    }
  };
}
