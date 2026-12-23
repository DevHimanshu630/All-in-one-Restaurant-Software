import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorBody } from './api-error.js';
import { REQUEST_ID_HEADER } from './request-id.middleware.js';

export interface RateRule {
  /** Names the counter. */
  name: string;
  /** Which requests it counts; the path is the one after `/api/v1`. */
  matches: (method: string, path: string) => boolean;
  /** Requests allowed from one address in each window. */
  limit: number;
  windowSeconds: number;
}

const posts =
  (...paths: string[]) =>
  (method: string, path: string) =>
    method === 'POST' && paths.includes(path);

/**
 * How often one address may do what. The tight rules are for the doors an
 * attacker tries: guessing passwords, making accounts in bulk and making the
 * server send email. The last rule is a ceiling for everything else; a busy
 * outlet with ten devices behind one connection stays far below it.
 *
 * A locked account (five wrong passwords) is a separate, older defence: this
 * one also stops one address from trying many accounts.
 */
export const RATE_RULES: readonly RateRule[] = [
  {
    name: 'login',
    // The platform team's two sign-in steps count with the rest: the second
    // is a six-digit code, which must not be guessable by trying.
    matches: posts(
      '/auth/login',
      '/platform/auth/login',
      '/platform/auth/verify',
    ),
    limit: 10,
    windowSeconds: 60,
  },
  {
    name: 'signup',
    matches: posts('/auth/signup'),
    limit: 5,
    windowSeconds: 3600,
  },
  {
    name: 'email',
    matches: posts('/auth/forgot-password', '/auth/resend-verification'),
    limit: 5,
    windowSeconds: 900,
  },
  {
    name: 'token',
    matches: posts(
      '/auth/reset-password',
      '/auth/reset-password/check',
      '/auth/verify-email',
      '/platform/auth/set-password',
      '/platform/auth/set-password/check',
    ),
    limit: 20,
    windowSeconds: 900,
  },
  { name: 'all', matches: () => true, limit: 1200, windowSeconds: 60 },
];

/** The part of Redis the limiter needs, so a test can stand in for it. */
export interface CounterStore {
  /** Adds one to a counter that ends after `seconds`; returns the count and the seconds left. */
  hit(key: string, seconds: number): Promise<{ count: number; ttl: number }>;
}

interface RedisLike {
  eval(script: string, keys: number, ...args: (string | number)[]): unknown;
}

// One round trip, and the counter can never be left without an end time.
const HIT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {count, ttl}
`;

export const redisCounters = (redis: RedisLike): CounterStore => ({
  async hit(key, seconds) {
    const [count, ttl] = (await redis.eval(HIT, 1, key, seconds)) as [
      number,
      number,
    ];
    return { count, ttl };
  },
});

export interface RateDecision {
  allowed: boolean;
  rule?: RateRule;
  retryAfterSeconds?: number;
}

/**
 * Counts a request against every rule that matches it. The first rule that
 * is over its limit refuses the request.
 */
export async function checkRate(
  store: CounterStore,
  rules: readonly RateRule[],
  address: string,
  method: string,
  path: string,
): Promise<RateDecision> {
  for (const rule of rules) {
    if (!rule.matches(method, path)) continue;
    const { count, ttl } = await store.hit(
      `rate:${rule.name}:${address}`,
      rule.windowSeconds,
    );
    if (count > rule.limit) {
      return { allowed: false, rule, retryAfterSeconds: Math.max(ttl, 1) };
    }
  }
  return { allowed: true };
}

const waitText = (seconds: number) =>
  seconds < 90
    ? 'a minute'
    : seconds < 3600
      ? `${Math.ceil(seconds / 60)} minutes`
      : 'an hour';

/**
 * Refuses requests from an address that is over a limit, with 429 and a
 * `Retry-After` header. If the counters cannot be reached the request goes
 * through: a restaurant must not stop billing because Redis is down.
 */
export function rateLimitMiddleware(
  store: CounterStore,
  prefix: string,
  rules: readonly RateRule[] = RATE_RULES,
  onError: (error: unknown) => void = () => undefined,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // A browser's preflight carries no cookies and does no work.
    if (req.method === 'OPTIONS') return next();
    const path = req.path.startsWith(prefix)
      ? req.path.slice(prefix.length)
      : req.path;
    const address = req.ip ?? 'unknown';
    checkRate(store, rules, address, req.method, path).then(
      (decision) => {
        if (decision.allowed) return next();
        const seconds = decision.retryAfterSeconds ?? 60;
        const body: ApiErrorBody = {
          error: {
            code: 'TOO_MANY_REQUESTS',
            message: `Too many attempts. Please wait ${waitText(seconds)} and try again.`,
            requestId: String(req.headers[REQUEST_ID_HEADER] ?? ''),
          },
        };
        res.setHeader('Retry-After', String(seconds));
        res.status(429).json(body);
      },
      (error: unknown) => {
        onError(error);
        next();
      },
    );
  };
}
