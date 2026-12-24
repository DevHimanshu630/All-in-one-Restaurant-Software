import { Injectable, Logger } from '@nestjs/common';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { OrderStatus } from '../database/types.js';
import { IntegrationMessagesService } from '../integrations/messages.service.js';
import { PROVIDER_NAMES } from '../integrations/providers.js';

/** What we tell a delivery app about an order. */
export type PlatformStatus = 'accepted' | 'ready' | 'cancelled';

const TELL: Partial<Record<OrderStatus, PlatformStatus>> = {
  confirmed: 'accepted',
  ready: 'ready',
  cancelled: 'cancelled',
};
const WORDS: Record<PlatformStatus, string> = {
  accepted: 'accepted',
  ready: 'ready for pick-up',
  cancelled: 'cancelled',
};

/**
 * Tells the delivery app when one of its orders moves on here. Nothing is
 * sent from inside the change itself: the news is written to the queue of
 * outgoing messages, which sends it a moment later and tries again when the
 * app does not answer. A failure here never fails the order.
 */
@Injectable()
export class DeliveryOutboxService {
  private readonly logger = new Logger(DeliveryOutboxService.name);

  constructor(
    private readonly platform: PlatformDbService,
    private readonly messages: IntegrationMessagesService,
  ) {}

  async orderChanged(
    tenantId: string,
    orderId: string,
    status: OrderStatus,
  ): Promise<void> {
    const tell = TELL[status];
    if (!tell) return;
    try {
      const order = await this.platform.db
        .selectFrom('orders')
        .select(['source', 'external_ref', 'outlet_id'])
        .where('id', '=', orderId)
        .where('tenant_id', '=', tenantId)
        .executeTakeFirst();
      if (!order?.source || !order.external_ref) return;
      if (tell === 'cancelled') {
        // The app cancelled it: there is nothing to tell the app.
        const theirs = await this.platform.db
          .selectFrom('external_orders')
          .select('status')
          .where('order_id', '=', orderId)
          .executeTakeFirst();
        if (theirs?.status === 'cancelled') return;
      }
      await this.messages.send({
        tenantId,
        outletId: order.outlet_id,
        provider: order.source,
        kind: 'delivery.status',
        summary: `Tell ${PROVIDER_NAMES[order.source] ?? order.source} that order ${order.external_ref} is ${WORDS[tell]}`,
        payload: {
          orderId,
          platformOrderId: order.external_ref,
          status: tell,
        },
        idempotencyKey: `delivery:${orderId}:${tell}`,
        subject: { type: 'order', id: orderId },
      });
    } catch (error) {
      this.logger.error(
        `Could not queue the status of order ${orderId} for its delivery app`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
