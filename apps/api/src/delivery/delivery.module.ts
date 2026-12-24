import { Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { OrdersModule } from '../orders/orders.module.js';
import { OutletsModule } from '../outlets/outlets.module.js';
import {
  DeliveryController,
  DeliveryWebhookController,
} from './delivery.controller.js';
import { DeliveryService } from './delivery.service.js';
import {
  DELIVERY_PLATFORMS,
  type DeliveryPlatform,
  DemoDeliveryPlatform,
} from './platforms.js';

/**
 * Orders from delivery apps. A real app (Swiggy, Zomato) is added to the
 * list below once its adapter is written against the app's official partner
 * API; the demo app is a stand-in and never exists in production.
 */
@Module({
  imports: [OrdersModule, OutletsModule],
  controllers: [DeliveryWebhookController, DeliveryController],
  providers: [
    {
      provide: DELIVERY_PLATFORMS,
      inject: [ENV],
      useFactory: (env: Env): DeliveryPlatform[] =>
        env.NODE_ENV === 'production' ? [] : [new DemoDeliveryPlatform()],
    },
    DeliveryService,
  ],
  exports: [DeliveryService, DELIVERY_PLATFORMS],
})
export class DeliveryModule {}
