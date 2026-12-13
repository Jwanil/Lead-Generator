import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import pino from 'pino';
import { afterAll, describe, expect, it } from 'vitest';
import { createSystemProcessor } from './system';

const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
const key = `leadgen:test:${randomUUID()}:heartbeat`;

afterAll(async () => {
  await redis.del(key);
  await redis.quit();
});

describe('system processor', () => {
  it('writes { at } to the heartbeat key', async () => {
    const at = new Date('2026-01-02T03:04:05.000Z');
    const process = createSystemProcessor({
      redis,
      logger: pino({ level: 'silent' }),
      now: () => at,
      key,
    });
    await process({ name: 'heartbeat' });
    expect(JSON.parse((await redis.get(key)) ?? 'null')).toEqual({ at: at.toISOString() });
  });

  it('ignores unknown jobs without writing', async () => {
    const k2 = `${key}:other`;
    const process = createSystemProcessor({ redis, logger: pino({ level: 'silent' }), key: k2 });
    await process({ name: 'nope' });
    expect(await redis.get(k2)).toBeNull();
  });
});
