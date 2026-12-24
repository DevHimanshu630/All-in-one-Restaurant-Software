import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module.js';
import { ENV, type Env } from '../config/env.js';
import {
  CUSTOMER_GATEWAY,
  type CustomerGateway,
  NoGateway,
  PretendGateway,
} from './gateway.js';
import {
  BillOnlinePaymentsController,
  OnlinePaymentWebhookController,
  OnlinePaymentsController,
  PayPageController,
} from './online-payments.controller.js';
import { OnlinePaymentsService } from './online-payments.service.js';

/** Which gateway customers pay through. A new one is added here and nowhere else. */
export function customerGateway(env: Env): CustomerGateway {
  const chosen =
    env.PAYMENT_PROVIDER ?? (env.NODE_ENV === 'production' ? 'none' : 'test');
  if (chosen === 'test') {
    if (env.NODE_ENV === 'production')
      throw new Error(
        'The test payment gateway cannot be used in production. Set PAYMENT_PROVIDER.',
      );
    return new PretendGateway();
  }
  return new NoGateway();
}

/** Customers paying a bill online through a payment gateway, and refunds of those payments. */
@Module({
  imports: [BillingModule],
  controllers: [
    BillOnlinePaymentsController,
    // Before the one with ":id" in its paths, so "webhook" is never read as an id.
    OnlinePaymentWebhookController,
    OnlinePaymentsController,
    PayPageController,
  ],
  providers: [
    { provide: CUSTOMER_GATEWAY, inject: [ENV], useFactory: customerGateway },
    OnlinePaymentsService,
  ],
  exports: [OnlinePaymentsService, CUSTOMER_GATEWAY],
})
export class OnlinePaymentsModule {}
