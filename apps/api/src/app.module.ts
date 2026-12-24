import { Module } from '@nestjs/common';
import { createObserveModule } from '@nestjs/observe';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BillingModule } from './billing/billing.module.js';
import { CacheModule } from './cache/cache.module.js';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { IntegrationsModule } from './integrations/integrations.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { PlatformCoreModule } from './platform/platform-core.module.js';
import { PlatformModule } from './platform/platform.module.js';
import { PurchasingModule } from './purchasing/purchasing.module.js';
import { RecipesModule } from './recipes/recipes.module.js';
import { KitchenModule } from './kitchen/kitchen.module.js';

import { MailModule } from './mail/mail.module.js';
import { MenuModule } from './menu/menu.module.js';
import { DeliveryCoreModule } from './delivery/delivery-core.module.js';
import { DeliveryModule } from './delivery/delivery.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OnlinePaymentsModule } from './online-payments/online-payments.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { OutletsModule } from './outlets/outlets.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { RestaurantModule } from './restaurant/restaurant.module.js';
import { FilesModule } from './storage/files.module.js';
import { StaffModule } from './staff/staff.module.js';
import { SubscriptionsModule } from './subscriptions/subscriptions.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'api',
    }),
    ConfigModule,
    DatabaseModule,
    CacheModule,
    PlatformCoreModule,
    FilesModule,
    MailModule,
    RealtimeModule,
    AuthModule,
    HealthModule,
    StaffModule,
    AuditModule,
    RestaurantModule,
    OutletsModule,
    MenuModule,
    BillingModule,
    OrdersModule,
    KitchenModule,
    InventoryModule,
    RecipesModule,
    PurchasingModule,
    PlatformModule,
    SubscriptionsModule,
    IntegrationsModule,
    NotificationsModule,
    OnlinePaymentsModule,
    DeliveryCoreModule,
    DeliveryModule,
  ],
})
export class AppModule {}
