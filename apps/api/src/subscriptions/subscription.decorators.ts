import { SetMetadata } from '@nestjs/common';
import type { FeatureKey } from './entitlements.js';

export const REQUIRED_FEATURE = 'subscription:feature';

/**
 * Names the part of the product an endpoint belongs to. A restaurant whose
 * plan does not include it gets 403 `FEATURE_NOT_IN_PLAN`, whatever the
 * person's role. Put it on the controller, so a new endpoint is covered too.
 */
export const RequireFeature = (feature: FeatureKey) =>
  SetMetadata(REQUIRED_FEATURE, feature);

export const WHEN_READ_ONLY = 'subscription:when-read-only';

/**
 * Marks the few endpoints that still accept changes while a restaurant is
 * read-only (trial over, payment missed for too long, or cancelled): signing
 * in and out, and everything needed to pay. Reading is always allowed.
 */
export const AllowedWhenReadOnly = () => SetMetadata(WHEN_READ_ONLY, true);
