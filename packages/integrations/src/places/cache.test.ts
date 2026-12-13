import { Redis } from 'ioredis';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { RedisPlacesCache } from './cache';

const url = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
if (process.env.TEST_REDIS_DB) url.pathname = `/${Number(process.env.TEST_REDIS_DB)}`;
const redis = new Redis(url.toString());
const keyPrefix = 'leadgen:test:places';

beforeEach(async () => {
  const keys = await redis.keys(`${keyPrefix}:*`);
  if (keys.length) await redis.del(...keys);
});
afterAll(async () => {
  await redis.quit();
});

describe('RedisPlacesCache', () => {
  it('stores JSON with EX ttlSeconds under the kind/id key', async () => {
    const cache = new RedisPlacesCache({ redis, ttlSeconds: 3600, keyPrefix });
    expect(await cache.get('FAKE_IN_001', 'details')).toBeNull();
    await cache.set('FAKE_IN_001', 'details', { id: 'FAKE_IN_001', rating: 4.5 });
    expect(await cache.get('FAKE_IN_001', 'details')).toEqual({ id: 'FAKE_IN_001', rating: 4.5 });
    expect(await cache.get('FAKE_IN_001', 'reviews')).toBeNull();
    const ttl = await redis.ttl(`${keyPrefix}:details:FAKE_IN_001`);
    expect(ttl).toBeGreaterThan(3500);
    expect(ttl).toBeLessThanOrEqual(3600);
  });

  it('uses the production key prefix by default', async () => {
    const cache = new RedisPlacesCache({ redis, ttlSeconds: 5 });
    await cache.set('FAKE_US_TTLKEY', 'reviews', [{ text: 'x', rating: 5 }]);
    expect(await redis.ttl('leadgen:places:reviews:FAKE_US_TTLKEY')).toBeGreaterThan(0);
    await redis.del('leadgen:places:reviews:FAKE_US_TTLKEY');
  });
});
