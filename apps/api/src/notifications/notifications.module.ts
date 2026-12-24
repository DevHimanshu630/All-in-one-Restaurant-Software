import { Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import {
  SMS_PROVIDER,
  TestSmsProvider,
  TestWhatsAppProvider,
  WHATSAPP_PROVIDER,
} from './channels.js';
import {
  NotificationsController,
  WhatsAppWebhookController,
} from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

/** True when SMS and WhatsApp go to the in-memory stand-ins: everywhere but production, unless set. */
const testing = (env: Env) =>
  (env.MESSAGING_PROVIDER ??
    (env.NODE_ENV === 'production' ? 'none' : 'test')) === 'test';

/**
 * Messages to customers by email, SMS and WhatsApp. Global, so billing and
 * orders can say "this bill was paid" without depending on how messages go out.
 */
@Global()
@Module({
  controllers: [NotificationsController, WhatsAppWebhookController],
  providers: [
    // A real provider is added here, written to the same interface.
    {
      provide: SMS_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) => (testing(env) ? new TestSmsProvider() : null),
    },
    {
      provide: WHATSAPP_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) =>
        testing(env) ? new TestWhatsAppProvider() : null,
    },
    NotificationsService,
  ],
  exports: [NotificationsService, SMS_PROVIDER, WHATSAPP_PROVIDER],
})
export class NotificationsModule {}
