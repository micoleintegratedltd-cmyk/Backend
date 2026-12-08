import type { RequestHandler } from 'express';
import type { Database } from '../database/database.js';
import type { Clock } from '../kernel/clock.js';
import { TooManyRequestsError } from '../kernel/errors.js';

export interface RateLimitRule {
  points: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

// A fixed-window rate limiter. Counts live in platform.rate_limits, so every API instance shares them.
export class RateLimiter {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  // Counts one hit for `key` and says whether it's still within the limit.
  async hit(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
    const now = this.clock.now();
    const resetAt = new Date(now.getTime() + rule.windowSeconds * 1000);
    // Raw SQL, because Prisma's upsert can't reset or increment depending on the window in one atomic
    // statement.
    const [row] = await this.db.client.$queryRaw<{ points: number; expires_at: Date }[]>`
      INSERT INTO platform.rate_limits (key, points, expires_at)
      VALUES (${key}, 1, ${resetAt})
      ON CONFLICT (key) DO UPDATE SET
        points = CASE WHEN platform.rate_limits.expires_at <= ${now} THEN 1 ELSE platform.rate_limits.points + 1 END,
        expires_at = CASE WHEN platform.rate_limits.expires_at <= ${now} THEN ${resetAt} ELSE platform.rate_limits.expires_at END
      RETURNING points, expires_at`;
    const points = row?.points ?? 1;
    const expiresAt = row?.expires_at ?? resetAt;
    return {
      allowed: points <= rule.points,
      remaining: Math.max(0, rule.points - points),
      retryAfterSeconds: Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000)),
    };
  }

  // Same as `hit`, but throws TooManyRequestsError once the limit is passed.
  async consume(key: string, rule: RateLimitRule, message?: string): Promise<void> {
    const result = await this.hit(key, rule);
    if (!result.allowed) throw new TooManyRequestsError(message, result.retryAfterSeconds);
  }

  // Resets the counter for `key`, for example after a successful login.
  async reset(key: string): Promise<void> {
    await this.db.client.rateLimit.deleteMany({ where: { key } });
  }

  // Deletes counters whose window has ended.
  async purgeExpired(): Promise<number> {
    const { count } = await this.db.prisma.rateLimit.deleteMany({
      where: { expiresAt: { lte: this.clock.now() } },
    });
    return count;
  }

  // Express middleware that limits requests per client IP under the given name.
  middleware(name: string, rule: RateLimitRule): RequestHandler {
    return async (req, _res, next) => {
      await this.consume(`${name}:ip:${req.ip ?? 'unknown'}`, rule);
      next();
    };
  }
}
