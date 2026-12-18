import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import { Observable } from 'rxjs';
import { REDIS } from '../cache/cache.constants.js';
import { createRedis } from '../cache/cache.module.js';
import { ENV, type Env } from '../config/env.js';
import { RequestContext } from '../logging/request-context.js';

/**
 * Something that changed at an outlet. Screens that show it load it again;
 * the event itself carries only what is needed to decide whether to.
 */
export interface OutletEvent {
  /** What changed: `order`, `kot`, `bill`, `table`, `kitchen`. */
  topic: string;
  action: string;
  [key: string]: unknown;
}

interface Envelope {
  tenantId: string;
  outletId: string;
  event: OutletEvent;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREFIX = 'rt:';
const channel = (tenantId: string, outletId: string) =>
  `${PREFIX}${tenantId}:${outletId}`.toLowerCase();

/**
 * Live updates. Every open screen of an outlet listens on that outlet's
 * channel, which is named by tenant and outlet, so an event can only reach
 * the restaurant and outlet it belongs to.
 *
 * Events go through Redis, so they reach screens connected to any API
 * server. When Redis is down they still reach the screens of this server.
 */
@Injectable()
export class RealtimeService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Realtime');
  private readonly listeners = new Map<
    string,
    Set<(event: OutletEvent) => void>
  >();
  private subscriber?: Redis;
  private subscribed = false;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onModuleInit(): Promise<void> {
    // A connection that is subscribed cannot run other commands, so it needs its own.
    const subscriber = createRedis(this.env.REDIS_URL);
    this.subscriber = subscriber;
    subscriber.on('ready', () => {
      subscriber
        .psubscribe(`${PREFIX}*`)
        .then(() => (this.subscribed = true))
        .catch(() => (this.subscribed = false));
    });
    subscriber.on('close', () => (this.subscribed = false));
    subscriber.on('pmessage', (_pattern, name: string, message: string) => {
      try {
        this.deliver(name, JSON.parse(message) as OutletEvent);
      } catch {
        this.logger.warn(`Ignored a live update that could not be read.`);
      }
    });
    await subscriber.connect().catch(() => undefined);
  }

  onApplicationShutdown(): void {
    this.subscriber?.disconnect();
  }

  /**
   * Announces a change once the request that made it has succeeded, so a
   * screen never hears about something that was then rolled back. Outside a
   * request it is announced at once.
   */
  announce(tenantId: string, outletId: string, event: OutletEvent): void {
    const store = RequestContext.get();
    if (store?.events) store.events.push({ tenantId, outletId, event });
    else this.publish(tenantId, outletId, event);
  }

  /** Sends what the current request announced. Called when it has succeeded. */
  flush(): void {
    const store = RequestContext.get();
    if (!store?.events?.length) return;
    const waiting = store.events as Envelope[];
    store.events = [];
    // The same change is often announced by several steps of one request.
    const seen = new Set<string>();
    for (const { tenantId, outletId, event } of waiting) {
      const key = JSON.stringify([tenantId, outletId, event]);
      if (seen.has(key)) continue;
      seen.add(key);
      this.publish(tenantId, outletId, event);
    }
  }

  publish(tenantId: string, outletId: string, event: OutletEvent): void {
    if (!UUID.test(tenantId) || !UUID.test(outletId)) {
      throw new Error('A live update needs a tenant id and an outlet id.');
    }
    const name = channel(tenantId, outletId);
    if (this.subscribed && this.redis.status === 'ready') {
      this.redis
        .publish(name, JSON.stringify(event))
        .catch(() => this.deliver(name, event));
    } else {
      this.deliver(name, event);
    }
  }

  /** The changes at one outlet, from now on. */
  listen(tenantId: string, outletId: string): Observable<OutletEvent> {
    const name = channel(tenantId, outletId);
    return new Observable<OutletEvent>((subscriber) => {
      const listener = (event: OutletEvent) => subscriber.next(event);
      const set = this.listeners.get(name) ?? new Set();
      set.add(listener);
      this.listeners.set(name, set);
      return () => {
        set.delete(listener);
        if (set.size === 0) this.listeners.delete(name);
      };
    });
  }

  private deliver(name: string, event: OutletEvent): void {
    for (const listener of this.listeners.get(name) ?? []) listener(event);
  }
}
