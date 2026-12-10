import { Injectable, Logger } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';

interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';

/**
 * Stockage Redis pour le rate-limiting (multi-instances).
 * Si Redis est absent (noop), on retombe sur un stockage en mémoire.
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly memory = new Map<string, { count: number; expires: number }>();

  constructor(private readonly redis: Redis) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const redisKey = `throttle:${throttlerName}:${key}`;

    try {
      const count = await this.redis.incr(redisKey);
      // Client noop : incr renvoie null → on bascule en mémoire.
      if (typeof count !== 'number') throw new Error('noop');
      if (count === 1) {
        await this.redis.pexpire(redisKey, ttl);
      }
      const pttl = await this.redis.pttl(redisKey);
      const timeToExpire = pttl > 0 ? pttl : ttl;
      return {
        totalHits: count,
        timeToExpire,
        isBlocked: count > limit,
        timeToBlockExpire: count > limit ? timeToExpire : 0,
      };
    } catch {
      // Fallback mémoire
      const now = Date.now();
      let entry = this.memory.get(redisKey);
      if (!entry || entry.expires < now) {
        entry = { count: 0, expires: now + ttl };
        this.memory.set(redisKey, entry);
      }
      entry.count += 1;
      const timeToExpire = Math.max(0, entry.expires - now);
      return {
        totalHits: entry.count,
        timeToExpire,
        isBlocked: entry.count > limit,
        timeToBlockExpire: entry.count > limit ? timeToExpire : 0,
      };
    }
  }
}