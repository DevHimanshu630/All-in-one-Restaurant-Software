import type { Request } from 'express';
import type { PlatformRole } from '../database/types.js';
import type { PlatformPermission } from './platform.permissions.js';

/** The platform user making the current request. Set by the platform session middleware. */
export interface PlatformAuth {
  userId: string;
  sessionId: string;
  name: string;
  email: string;
  role: PlatformRole;
  permissions: readonly PlatformPermission[];
}

export type PlatformRequest = Request & {
  platformAuth?: PlatformAuth;
  platformAuthError?: unknown;
};

/** A different cookie from the restaurant one, so the two never stand in for each other. */
export const PLATFORM_COOKIE = 'rms_platform_session';

/** A platform session ends after this long without use… */
export const PLATFORM_IDLE_MS = 8 * 60 * 60 * 1000;
/** …and in any case this long after sign-in. */
export const PLATFORM_MAX_MS = 7 * 24 * 60 * 60 * 1000;

/** The emailed sign-in code works for this long… */
export const LOGIN_CODE_MS = 10 * 60 * 1000;
/** …and for this many guesses. */
export const LOGIN_CODE_ATTEMPTS = 5;

/** The link to choose a password (invitation or reset) works for this long. */
export const SET_PASSWORD_MS = 48 * 60 * 60 * 1000;
