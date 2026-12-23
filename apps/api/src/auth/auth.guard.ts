import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiException } from '../common/api-error.js';
import {
  ALLOWED_BEFORE_PASSWORD_CHANGE,
  IS_PUBLIC,
  REQUIRED_PERMISSION,
} from './auth.decorators.js';
import type { AuthedRequest } from './auth.types.js';
import type { Permission } from './permissions.js';
import { PlatformSettingsService } from '../platform/platform-settings.service.js';
import {
  DURING_MAINTENANCE,
  PLATFORM_AREA,
  PLATFORM_PERMISSION,
} from '../platform/platform.decorators.js';
import type { PlatformPermission } from '../platform/platform.permissions.js';
import type { PlatformRequest } from '../platform/platform.types.js';
import { FEATURES, type FeatureKey } from '../subscriptions/entitlements.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import {
  REQUIRED_FEATURE,
  WHEN_READ_ONLY,
} from '../subscriptions/subscription.decorators.js';

/**
 * Applied to every endpoint. An endpoint is private unless it is marked
 * @Public(), so a new endpoint can never be left open by forgetting a line.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    // Absent in tests that put the app together without the platform area.
    @Optional() private readonly settings?: PlatformSettingsService,
    @Optional() private readonly entitlements?: EntitlementsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PLATFORM_AREA, targets))
      return this.platformArea(context);

    // Maintenance closes the restaurant side, public pages included. The
    // platform area above stays open, so the team can switch it off again.
    if (
      this.settings &&
      !this.reflector.getAllAndOverride<boolean>(DURING_MAINTENANCE, targets)
    ) {
      const maintenance = await this.settings.get('maintenance');
      if (maintenance.on)
        throw new ApiException(
          503,
          'MAINTENANCE',
          maintenance.message ||
            'RMS is being updated. Please try again in a few minutes.',
        );
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (req.authError) throw req.authError;
    if (!req.auth) {
      throw new ApiException(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    }

    if (
      req.auth.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(
        ALLOWED_BEFORE_PASSWORD_CHANGE,
        targets,
      )
    ) {
      throw new ApiException(
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'Choose your own password before continuing.',
      );
    }

    const needed = this.reflector.getAllAndOverride<Permission[] | undefined>(
      REQUIRED_PERMISSION,
      targets,
    );
    const held = req.auth.permissions;
    if (needed?.length && !needed.some((p) => held.includes(p))) {
      throw new ApiException(
        403,
        'FORBIDDEN',
        'You do not have permission to do this.',
      );
    }
    if (this.entitlements) await this.subscription(req, targets);
    return true;
  }

  /**
   * What the restaurant's subscription allows, checked after what the
   * person's role allows.
   * - A restaurant that is read-only (trial over, renewal unpaid for too
   *   long, cancelled) can read everything and change nothing, except to
   *   sign out and to pay.
   * - A part of the product that is not in the plan is closed, reading too.
   */
  private async subscription(
    req: AuthedRequest,
    targets: Parameters<Reflector['getAllAndOverride']>[1],
  ): Promise<void> {
    const feature = this.reflector.getAllAndOverride<FeatureKey | undefined>(
      REQUIRED_FEATURE,
      targets,
    );
    const changes = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const guarded =
      changes &&
      !this.reflector.getAllAndOverride<boolean>(WHEN_READ_ONLY, targets);
    if (!feature && !guarded) return;
    const entitlements = await this.entitlements!.for(req.auth!.tenantId);
    if (guarded && entitlements.access === 'read_only')
      throw new ApiException(
        403,
        'SUBSCRIPTION_READ_ONLY',
        entitlements.status === 'cancelled'
          ? 'Your subscription has ended, so nothing can be changed. Your data is safe. The owner can subscribe again under Settings → Subscription.'
          : 'Your subscription needs a payment, so nothing can be changed for now. Your data is safe. The owner can pay under Settings → Subscription.',
      );
    if (feature && !entitlements.features[feature])
      throw new ApiException(
        403,
        'FEATURE_NOT_IN_PLAN',
        `${FEATURES[feature].label} is not part of the ${entitlements.plan.name} plan. The owner can upgrade under Settings → Subscription.`,
      );
  }

  /**
   * The platform administrator area. Only a platform session opens it. A
   * restaurant user, whatever their role, gets 403: there is no restaurant
   * permission that leads here.
   */
  private platformArea(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<PlatformRequest & AuthedRequest>();
    if (req.platformAuthError) throw req.platformAuthError;
    if (!req.platformAuth) {
      if (req.auth)
        throw new ApiException(
          403,
          'FORBIDDEN',
          'This area is for the platform team only.',
        );
      throw new ApiException(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    }
    const needed = this.reflector.getAllAndOverride<
      PlatformPermission[] | undefined
    >(PLATFORM_PERMISSION, [context.getHandler(), context.getClass()]);
    const held = req.platformAuth.permissions;
    if (needed?.length && !needed.some((p) => held.includes(p)))
      throw new ApiException(
        403,
        'FORBIDDEN',
        'Your platform role does not allow this.',
      );
    return true;
  }
}
