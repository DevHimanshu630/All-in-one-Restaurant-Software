import type { Request } from 'express';
import type { UserRole } from '../database/types.js';
import type { Permission } from './permissions.js';

/** Who is making the current request. Set by the session middleware. */
export interface AuthContext {
  userId: string;
  tenantId: string;
  sessionId: string;
  role: UserRole;
  /** What the role may do in this restaurant, as its owner has set it. */
  permissions: readonly Permission[];
  /** True until a staff member replaces their temporary password. */
  mustChangePassword: boolean;
}

export type AuthedRequest = Request & {
  auth?: AuthContext;
  /** Set when the session could not be checked (for example the database is down). */
  authError?: unknown;
};

export const SESSION_COOKIE = 'rms_session';

/** A session ends after this long without use… */
export const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
/** …and in any case this long after sign-in. */
export const SESSION_MAX_MS = 30 * 24 * 60 * 60 * 1000;

/** Sign-in is paused after this many wrong passwords in a row… */
export const MAX_FAILED_LOGINS = 5;
/** …for this long. */
export const LOCK_MS = 15 * 60 * 1000;
