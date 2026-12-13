/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 10 implements this */
import type { Redis } from 'ioredis';
import { NotImplementedError } from '../not-implemented';
import type { PlacesCache } from './types';

/** Short-TTL cache for live Places content (keys `leadgen:places:<kind>:<id>`). */
export class RedisPlacesCache implements PlacesCache {
  constructor(private readonly o: { redis: Redis; ttlSeconds: number }) {}
  async get(placeId: string, kind: 'details' | 'reviews'): Promise<unknown | null> {
    throw new NotImplementedError('RedisPlacesCache.get');
  }
  async set(placeId: string, kind: 'details' | 'reviews', v: unknown): Promise<void> {
    throw new NotImplementedError('RedisPlacesCache.set');
  }
}
