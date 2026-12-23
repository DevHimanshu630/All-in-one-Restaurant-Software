import {
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { PlatformPermission } from './platform.permissions.js';
import type { PlatformAuth, PlatformRequest } from './platform.types.js';

export const PLATFORM_AREA = 'platform:area';

/**
 * Marks a controller as part of the platform administrator area. The auth
 * guard then asks for a platform session instead of a restaurant one: a
 * restaurant user gets 403 on every endpoint, whatever their role.
 */
export const PlatformArea = () => SetMetadata(PLATFORM_AREA, true);

export const PLATFORM_PERMISSION = 'platform:permission';

/** Names the platform permission an endpoint needs. With several, any one is enough. */
export const RequirePlatformPermission = (
  ...permissions: PlatformPermission[]
) => SetMetadata(PLATFORM_PERMISSION, permissions);

export const DURING_MAINTENANCE = 'platform:during-maintenance';

/** Marks the few restaurant-side endpoints that still answer in maintenance mode. */
export const AllowedDuringMaintenance = () =>
  SetMetadata(DURING_MAINTENANCE, true);

/** The signed-in platform user of the current request. */
export const CurrentPlatformUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): PlatformAuth => {
    const auth = ctx.switchToHttp().getRequest<PlatformRequest>().platformAuth;
    if (!auth)
      throw new Error('@CurrentPlatformUser() used on a public endpoint.');
    return auth;
  },
);
