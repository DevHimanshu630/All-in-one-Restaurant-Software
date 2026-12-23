import type { PlatformRole } from '../database/types.js';

/** Everything a platform user can be allowed to do. The list is fixed. */
export const PLATFORM_PERMISSIONS = [
  'restaurants.view',
  'restaurants.activate',
  'restaurants.suspend',
  'team.manage',
  'settings.view',
  'settings.manage',
  'audit.view',
  'announcements.manage',
  'usage.view',
  'health.view',
  'plans.view',
  'plans.manage',
  'subscriptions.manage',
  'reports.view',
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

/**
 * What each platform role may do. Unlike restaurant roles these cannot be
 * edited from a screen: a change here is a code change, reviewed like one.
 *
 * - owner: everything, and the only role that manages the team, the settings
 *   and reads the audit log.
 * - support: looks after restaurants day to day.
 * - finance: subscriptions and money. Reads restaurants, plans and reports,
 *   and records payments. Only the owner changes plans and prices.
 */
export const PLATFORM_ROLE_PERMISSIONS: Record<
  PlatformRole,
  readonly PlatformPermission[]
> = {
  owner: PLATFORM_PERMISSIONS,
  support: [
    'restaurants.view',
    'restaurants.activate',
    'restaurants.suspend',
    'settings.view',
    'announcements.manage',
    'usage.view',
    'health.view',
    'plans.view',
  ],
  // Finance looks after money coming in: it records payments made outside the
  // gateway, extends a trial or a grace period, and reads the reports.
  finance: [
    'restaurants.view',
    'settings.view',
    'usage.view',
    'plans.view',
    'subscriptions.manage',
    'reports.view',
  ],
};

export const PLATFORM_ROLES = ['owner', 'support', 'finance'] as const;
