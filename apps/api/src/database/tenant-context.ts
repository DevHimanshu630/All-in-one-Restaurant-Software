import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<{ tenantId: string }>();

/**
 * Carries the tenant of the current request through async calls, so services
 * do not have to pass it down by hand. The auth layer calls `run` once it
 * knows which tenant the signed-in user belongs to.
 */
export const TenantContext = {
  run<T>(tenantId: string, fn: () => T): T {
    return storage.run({ tenantId }, fn);
  },
  /** The current tenant id, or undefined outside a tenant request. */
  get(): string | undefined {
    return storage.getStore()?.tenantId;
  },
};
