import {
  type CounterStore,
  checkRate,
  RATE_RULES,
  rateLimitMiddleware,
} from './rate-limit.js';

/** Counters kept in memory, with a clock the test moves. */
function memoryStore() {
  const counters = new Map<string, { count: number; ends: number }>();
  let now = 0;
  const store: CounterStore = {
    hit(key, seconds) {
      const known = counters.get(key);
      const entry =
        known && known.ends > now ? known : { count: 0, ends: now + seconds };
      entry.count++;
      counters.set(key, entry);
      return Promise.resolve({ count: entry.count, ttl: entry.ends - now });
    },
  };
  return { store, advance: (seconds: number) => (now += seconds) };
}

describe('rate limits', () => {
  it('allows ten sign-in attempts a minute from one address, then refuses', async () => {
    const { store, advance } = memoryStore();
    const attempt = () =>
      checkRate(store, RATE_RULES, '10.0.0.1', 'POST', '/auth/login');
    for (let i = 0; i < 10; i++) expect((await attempt()).allowed).toBe(true);
    const refused = await attempt();
    expect(refused).toMatchObject({ allowed: false, retryAfterSeconds: 60 });
    expect(refused.rule?.name).toBe('login');
    // Another address is not affected.
    expect(
      (await checkRate(store, RATE_RULES, '10.0.0.2', 'POST', '/auth/login'))
        .allowed,
    ).toBe(true);
    // After the minute it is allowed again.
    advance(61);
    expect((await attempt()).allowed).toBe(true);
  });

  it('keeps sign-up, password emails and tokens to their own limits', async () => {
    const { store } = memoryStore();
    const until = async (path: string) => {
      let allowed = 0;
      while (
        (await checkRate(store, RATE_RULES, '10.0.0.9', 'POST', path)).allowed
      ) {
        allowed++;
      }
      return allowed;
    };
    expect(await until('/auth/signup')).toBe(5);
    expect(await until('/auth/forgot-password')).toBe(5);
    expect(await until('/auth/reset-password')).toBe(20);
  });

  it('does not count ordinary work against the sign-in limit', async () => {
    const { store } = memoryStore();
    for (let i = 0; i < 200; i++) {
      const decision = await checkRate(
        store,
        RATE_RULES,
        '10.0.0.3',
        'GET',
        '/outlets/1/orders',
      );
      expect(decision.allowed).toBe(true);
    }
    expect(
      (await checkRate(store, RATE_RULES, '10.0.0.3', 'POST', '/auth/login'))
        .allowed,
    ).toBe(true);
  });

  const call = (
    middleware: ReturnType<typeof rateLimitMiddleware>,
    path: string,
  ) =>
    new Promise<{ status?: number; body?: unknown; retry?: string }>(
      (resolve) => {
        const headers: Record<string, string> = {};
        const res = {
          setHeader: (name: string, value: string) => (headers[name] = value),
          status(code: number) {
            return {
              json: (body: unknown) =>
                resolve({ status: code, body, retry: headers['Retry-After'] }),
            };
          },
        };
        middleware(
          { method: 'POST', path, ip: '10.0.0.4', headers: {} } as never,
          res as never,
          () => resolve({}),
        );
      },
    );

  it('answers 429 in the standard error format with Retry-After', async () => {
    const { store } = memoryStore();
    const middleware = rateLimitMiddleware(store, '/api/v1');
    for (let i = 0; i < 10; i++) {
      expect(await call(middleware, '/api/v1/auth/login')).toEqual({});
    }
    const refused = await call(middleware, '/api/v1/auth/login');
    expect(refused.status).toBe(429);
    expect(refused.retry).toBe('60');
    expect(refused.body).toMatchObject({
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many attempts. Please wait a minute and try again.',
      },
    });
  });

  it('lets the request through when the counters cannot be reached', async () => {
    const seen: unknown[] = [];
    const middleware = rateLimitMiddleware(
      { hit: () => Promise.reject(new Error('Redis is down')) },
      '/api/v1',
      RATE_RULES,
      (error) => seen.push(error),
    );
    expect(await call(middleware, '/api/v1/auth/login')).toEqual({});
    expect(seen).toHaveLength(1);
  });
});
