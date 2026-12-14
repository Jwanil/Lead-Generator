import type { Redis } from 'ioredis';
import type { PlacesCache } from './types';

/**
 * Short-TTL cache for live Places content (rating, review count, reviews, opening hours...).
 * Keys are `leadgen:places:<kind>:<id>` and always expire (Places terms: no long-term storage).
 */
export class RedisPlacesCache implements PlacesCache {
  private readonly prefix: string;
  constructor(private readonly o: { redis: Redis; ttlSeconds: number; keyPrefix?: string }) {
    this.prefix = o.keyPrefix ?? 'leadgen:places';
  }
  private key(placeId: string, kind: 'details' | 'reviews'): string {
    return `${this.prefix}:${kind}:${placeId}`;
  }
  async get(placeId: string, kind: 'details' | 'reviews'): Promise<unknown | null> {
    const raw = await this.o.redis.get(this.key(placeId, kind));
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  async set(placeId: string, kind: 'details' | 'reviews', v: unknown): Promise<void> {
    await this.o.redis.set(this.key(placeId, kind), JSON.stringify(v), 'EX', this.o.ttlSeconds);
  }
}
