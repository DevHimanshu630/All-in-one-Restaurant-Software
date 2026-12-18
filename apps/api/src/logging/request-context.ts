import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestStore {
  requestId: string;
  /** Set by the auth layer once the user is known. */
  userId?: string;
  /** Where the request came from, for the audit log. */
  ip?: string;
  userAgent?: string;
  /** Live updates to send once the request has succeeded. */
  events?: unknown[];
}

const storage = new AsyncLocalStorage<RequestStore>();

/**
 * Facts about the request being handled, available anywhere without passing
 * them through every function. The logger reads it to stamp each log line.
 */
export const RequestContext = {
  run<T>(store: RequestStore, fn: () => T): T {
    return storage.run(store, fn);
  },
  get(): RequestStore | undefined {
    return storage.getStore();
  },
  /** Records the signed-in user for the rest of this request. */
  setUserId(userId: string): void {
    const store = storage.getStore();
    if (store) store.userId = userId;
  },
};
