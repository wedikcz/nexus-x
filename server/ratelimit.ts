export type RateLimitBucket = 'mission' | 'boardroom' | 'thumbnail' | 'research' | 'api';

export interface RateLimitRule {
  limit: number;
  windowMs: number;
  label: string;
}

export const RATE_LIMIT_RULES: Record<RateLimitBucket, RateLimitRule> = {
  mission: { limit: 3, windowMs: 60 * 60 * 1000, label: '3 / hod' },
  boardroom: { limit: 8, windowMs: 60 * 60 * 1000, label: '8 / hod' },
  thumbnail: { limit: 5, windowMs: 24 * 60 * 60 * 1000, label: '5 / 24h' },
  research: { limit: 20, windowMs: 60 * 60 * 1000, label: '20 / hod' },
  api: { limit: 60, windowMs: 60 * 1000, label: '60 req / min' },
};

export interface RateLimitCheckResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfter: number;
}

export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();

  constructor(private readonly rules: Record<RateLimitBucket, RateLimitRule> = RATE_LIMIT_RULES) {}

  checkAndConsume(bucket: RateLimitBucket, key: string, nowMs = Date.now()): RateLimitCheckResult {
    const rule = this.rules[bucket];
    const mapKey = `${bucket}:${key}`;
    const cutoff = nowMs - rule.windowMs;
    const recent = (this.hits.get(mapKey) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= rule.limit) {
      const oldest = recent[0] ?? nowMs;
      const resetAt = oldest + rule.windowMs;
      const retryAfter = Math.max(1, Math.ceil((resetAt - nowMs) / 1000));
      this.hits.set(mapKey, recent);
      return {
        allowed: false,
        limit: rule.limit,
        remaining: 0,
        resetAt,
        retryAfter,
      };
    }

    recent.push(nowMs);
    this.hits.set(mapKey, recent);
    const oldest = recent[0] ?? nowMs;
    return {
      allowed: true,
      limit: rule.limit,
      remaining: Math.max(0, rule.limit - recent.length),
      resetAt: oldest + rule.windowMs,
      retryAfter: 0,
    };
  }

  inspect(bucket: RateLimitBucket, key: string, nowMs = Date.now()): RateLimitCheckResult {
    const rule = this.rules[bucket];
    const mapKey = `${bucket}:${key}`;
    const cutoff = nowMs - rule.windowMs;
    const recent = (this.hits.get(mapKey) ?? []).filter((ts) => ts > cutoff);
    const oldest = recent[0] ?? nowMs;
    const resetAt = oldest + rule.windowMs;
    return {
      allowed: recent.length < rule.limit,
      limit: rule.limit,
      remaining: Math.max(0, rule.limit - recent.length),
      resetAt,
      retryAfter: recent.length >= rule.limit ? Math.max(1, Math.ceil((resetAt - nowMs) / 1000)) : 0,
    };
  }

  reset(): void {
    this.hits.clear();
  }
}

export const globalRateLimiter = new SlidingWindowRateLimiter();
