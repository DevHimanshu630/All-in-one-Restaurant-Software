import { Global, Module } from '@nestjs/common';
import { DeliveryOutboxService } from './delivery-outbox.service.js';

/**
 * The one part of delivery apps that orders need to know about: where to
 * say "this order moved on". Global, so orders do not depend on the rest.
 */
@Global()
@Module({
  providers: [DeliveryOutboxService],
  exports: [DeliveryOutboxService],
})
export class DeliveryCoreModule {}
