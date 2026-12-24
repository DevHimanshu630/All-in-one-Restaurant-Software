import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import {
  CurrentAuth,
  Public,
  RequirePermission,
} from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException, apiErrorSchema } from '../common/api-error.js';
import { AllowedDuringMaintenance } from '../platform/platform.decorators.js';
import {
  type DeliveryOrderView,
  type DeliveryResult,
  DeliveryService,
  type ItemLinkView,
} from './delivery.service.js';

const idParam = z.uuid({ error: 'Invalid id.' });
const platformParam = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,29}$/, { error: 'Unknown delivery app.' });
const listQuery = z.object({
  attention: z.enum(['true', 'false']).optional(),
});
const linkInput = z.object({
  /** The menu item this is. Null: not matched. */
  itemId: z.uuid({ error: 'Choose an item from your menu.' }).nullable(),
});
const FORBIDDEN = {
  status: 403,
  description:
    'The role may not do this, or the person does not work at this outlet.',
  standardSchema: apiErrorSchema,
};

/** Where delivery apps send their orders. */
@ApiTags('Delivery apps')
@Controller('delivery')
export class DeliveryWebhookController {
  constructor(private readonly delivery: DeliveryService) {}

  @Post(':platform/webhook')
  @Public()
  @AllowedDuringMaintenance()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Orders and order changes from a delivery app',
    description:
      'Called by the app, not by a browser. The message is checked the way the app defines, with the keys of the outlet it names; one that fails is rejected, changes nothing and is logged. A new order becomes a delivery order at that outlet and goes to the kitchen at once. The same order or the same message again makes nothing new. A cancellation cancels the order here and alerts staff.',
  })
  @ApiResponse({ status: 200, description: 'Handled (or already handled).' })
  @ApiResponse({
    status: 401,
    description: 'The message failed its check.',
    standardSchema: apiErrorSchema,
  })
  async webhook(
    @Param('platform', { schema: platformParam }) platform: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-delivery-signature') signature: string | undefined,
  ): Promise<{ outcome: DeliveryResult }> {
    const raw = req.rawBody?.toString('utf8') ?? JSON.stringify(req.body ?? {});
    const outcome = await this.delivery.webhook(platform, raw, signature);
    if (outcome === 'bad_signature')
      throw new ApiException(
        401,
        'BAD_SIGNATURE',
        'The signature is not valid.',
      );
    return { outcome };
  }
}

@ApiTags('Delivery apps')
@Controller()
@ApiResponse(FORBIDDEN)
export class DeliveryController {
  constructor(private readonly delivery: DeliveryService) {}

  @Get('outlets/:outletId/delivery-orders')
  @RequirePermission('orders.manage', 'billing.use')
  @ApiOperation({
    summary: 'Orders from delivery apps at an outlet',
    description:
      'The latest 50, newest first, each with what the app sent: items, prices and totals exactly as received. `attention=true` gives only those staff must look at: an item not on the menu, a change or a cancellation by the app.',
  })
  @ApiResponse({ status: 200, description: 'The orders.' })
  async list(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: idParam }) outletId: string,
    @Query({ schema: listQuery }) query: z.infer<typeof listQuery>,
  ): Promise<{ data: DeliveryOrderView[] }> {
    return {
      data: await this.delivery.list(
        auth,
        outletId,
        query.attention === 'true',
      ),
    };
  }

  @Get('orders/:id/delivery')
  @RequirePermission('orders.manage', 'billing.use')
  @ApiOperation({
    summary: 'What the delivery app sent for an order',
    description:
      "Null for an order staff took. The amounts are the app's own and are never worked out again here.",
  })
  @ApiResponse({ status: 200, description: 'The details, or null.' })
  async forOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<{ data: DeliveryOrderView | null }> {
    return { data: await this.delivery.forOrder(auth, id) };
  }

  @Post('delivery-orders/:id/seen')
  @HttpCode(200)
  @RequirePermission('orders.manage', 'billing.use')
  @ApiOperation({
    summary: 'Mark a delivery-app order as looked at',
    description: 'Takes it off the list of orders that need attention.',
  })
  @ApiResponse({ status: 200, description: 'The order.' })
  seen(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<DeliveryOrderView> {
    return this.delivery.seen(auth, id);
  }

  @Get('delivery/item-links')
  @RequirePermission('integrations.view')
  @ApiOperation({
    summary: 'How items of delivery apps match the menu',
    description:
      'Every item an app has sent, with the menu item it is matched to. Unmatched ones first.',
  })
  @ApiResponse({ status: 200, description: 'The items.' })
  async links(): Promise<{ data: ItemLinkView[] }> {
    return { data: await this.delivery.links() };
  }

  @Put('delivery/item-links/:id')
  @RequirePermission('integrations.view')
  @ApiOperation({
    summary: 'Match an item of a delivery app to a menu item',
    description:
      'From the next order on, the item is put on the order by itself. `itemId: null` removes the match.',
  })
  @ApiResponse({ status: 200, description: 'The item.' })
  link(
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: linkInput }) body: z.infer<typeof linkInput>,
  ): Promise<ItemLinkView> {
    return this.delivery.link(id, body.itemId);
  }

  @Post('outlets/:outletId/delivery-orders/demo')
  @HttpCode(200)
  @RequirePermission('integrations.view')
  @ApiOperation({
    summary: 'Send a test order from the demo delivery app',
    description:
      'For trying the flow. The demo app must be connected to the outlet. The order arrives exactly as from a real app: signed, checked, sent to the kitchen. Not a real service; it does not exist in production.',
  })
  @ApiResponse({ status: 200, description: 'What happened.' })
  demoOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: idParam }) outletId: string,
  ): Promise<{ platformOrderId: string; result: DeliveryResult }> {
    return this.delivery.demoOrder(auth, outletId);
  }

  @Post('delivery-orders/:id/demo-cancel')
  @HttpCode(200)
  @RequirePermission('integrations.view')
  @ApiOperation({
    summary: 'Have the demo delivery app cancel one of its orders',
    description: 'For trying what staff see when an app cancels.',
  })
  @ApiResponse({ status: 200, description: 'What happened.' })
  demoCancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<{ result: DeliveryResult }> {
    return this.delivery.demoCancel(auth, id);
  }
}
