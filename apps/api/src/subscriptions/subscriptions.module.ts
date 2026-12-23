import { Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { EntitlementsService } from './entitlements.service.js';
import { InvoicingService } from './invoicing.service.js';
import {
  NoProvider,
  PAYMENT_PROVIDER,
  type PaymentProvider,
  TestProvider,
} from './payment-providers.js';
import { PaymentsService } from './payments.service.js';
import { PlansService } from './plans.service.js';
import { SubscriptionAdminService } from './subscription-admin.service.js';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service.js';
import {
  PlatformPlansController,
  PlatformSubscriptionsController,
} from './subscriptions-platform.controller.js';
import {
  EntitlementsController,
  PaymentWebhookController,
  PlansPublicController,
  SubscriptionController,
} from './subscriptions.controller.js';
import { SubscriptionsService } from './subscriptions.service.js';

/** Which gateway takes subscription payments. A new one is added here and nowhere else. */
export function paymentProvider(env: Env): PaymentProvider {
  const chosen =
    env.PAYMENT_PROVIDER ?? (env.NODE_ENV === 'production' ? 'none' : 'test');
  if (chosen === 'test') {
    if (env.NODE_ENV === 'production')
      throw new Error(
        'The test payment gateway cannot be used in production. Set PAYMENT_PROVIDER.',
      );
    // Outside production a fixed secret is fine: no money moves.
    return new TestProvider(
      env.PAYMENT_TEST_SECRET ?? 'rms-test-gateway-secret',
    );
  }
  return new NoProvider();
}

/**
 * Subscriptions: plans, a restaurant's subscription, invoices, payments, and
 * holding each restaurant to what its plan includes.
 *
 * Global, because the limits are checked where things are created (outlets,
 * staff, menu items) and the auth guard asks what a restaurant may use.
 */
@Global()
@Module({
  controllers: [
    PlansPublicController,
    EntitlementsController,
    SubscriptionController,
    PaymentWebhookController,
    PlatformPlansController,
    PlatformSubscriptionsController,
  ],
  providers: [
    { provide: PAYMENT_PROVIDER, inject: [ENV], useFactory: paymentProvider },
    EntitlementsService,
    PlansService,
    InvoicingService,
    SubscriptionLifecycleService,
    PaymentsService,
    SubscriptionsService,
    SubscriptionAdminService,
  ],
  exports: [
    EntitlementsService,
    SubscriptionLifecycleService,
    SubscriptionAdminService,
    PlansService,
  ],
})
export class SubscriptionsModule {}
