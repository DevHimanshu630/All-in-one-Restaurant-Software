import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { API_ERROR_EXAMPLE, apiErrorSchema } from '../common/api-error.js';
import type { Paginated } from '../common/pagination.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import {
  type CreateCustomerInput,
  type Customer,
  CustomersService,
  createCustomerSchema,
  customerSchema,
  customerSearchQuery,
} from './customers.service.js';
import {
  type AddItemsInput,
  addItemsSchema,
  type CreateOrderInput,
  type MergeInput,
  mergeSchema,
  type OrderHistoryQuery,
  orderHistoryQuery,
  type SplitInput,
  splitSchema,
  cancelOrderSchema,
  createOrderSchema,
  type Order,
  type OrderStatusInput,
  type OrderSummary,
  orderIdSchema,
  orderItemIdSchema,
  orderSchema,
  orderStatusSchema,
  orderSummarySchema,
  prioritySchema,
  type RemoveItemInput,
  transferSchema,
  removeItemSchema,
  type UpdateItemInput,
  type UpdateOrderInput,
  updateItemSchema,
  updateOrderSchema,
} from './orders.schemas.js';
import { OrdersService } from './orders.service.js';
import {
  type CreateTableInput,
  createTableSchema,
  type DiningTable,
  TablesService,
  tableIdSchema,
  tableSchema,
  type UpdateTableInput,
  updateTableSchema,
} from './tables.service.js';

const INVALID = {
  status: 400,
  description: 'Invalid value, with one entry per field. Nothing is saved.',
  standardSchema: apiErrorSchema,
  example: API_ERROR_EXAMPLE,
};
const FORBIDDEN = {
  status: 403,
  description:
    'The role may not take orders, the person is not assigned to this outlet, or the action needs a manager or owner.',
  standardSchema: apiErrorSchema,
};
const MISSING = {
  status: 404,
  description: 'Not in this restaurant.',
  standardSchema: apiErrorSchema,
};
const CLOSED = {
  status: 409,
  description:
    'The order is completed, cancelled or merged, or its bill has been issued, and cannot be changed.',
  standardSchema: apiErrorSchema,
};
const ORDER = { status: 200, standardSchema: orderSchema };

@ApiTags('Orders')
@Controller('outlets/:outletId/orders')
@RequirePermission('orders.manage')
@ApiResponse(FORBIDDEN)
@ApiResponse(MISSING)
export class OutletOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @ApiOperation({
    summary: 'The orders being served at an outlet',
    description:
      'Every order that is not completed, cancelled or merged. Urgent orders first, then the oldest.',
  })
  @ApiResponse({ status: 200, standardSchema: z.array(orderSummarySchema) })
  live(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<OrderSummary[]> {
    return this.orders.listLive(auth, outletId);
  }

  @Get('history')
  @ApiOperation({
    summary: 'Every order of an outlet',
    description:
      'Newest first, with paging: completed, cancelled and merged orders included. `from` and `to` are business days. `q` is an order number (`27` or `#27`) or part of a customer name, mobile number or table. `staffId` matches the person who took the order or its waiter. Filters combine. Everyone who takes orders at the outlet sees all its orders.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.object({
      data: z.array(orderSummarySchema),
      meta: z.object({
        page: z.number().int(),
        pageSize: z.number().int(),
        total: z.number().int(),
        totalPages: z.number().int(),
      }),
    }),
  })
  @ApiResponse(INVALID)
  history(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: orderHistoryQuery }) query: OrderHistoryQuery,
  ): Promise<Paginated<OrderSummary>> {
    return this.orders.history(auth, outletId, query);
  }

  @Get('setup')
  @ApiOperation({
    summary: 'How this outlet takes orders',
    description:
      'The order types it offers, the people who can be the waiter of an order (everyone active who takes orders here), and whether a paper kitchen ticket is printed when an order is sent.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.object({
      orderTypes: z.array(z.enum(['dine_in', 'takeaway', 'delivery'])),
      waiters: z.array(z.object({ id: z.uuid(), name: z.string() })),
      kotPrinting: z.boolean(),
      kitchenPaper: z.enum(['58mm', '80mm', 'a4']),
    }),
  })
  setup(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ) {
    return this.orders.setup(auth, outletId);
  }

  @Post()
  @ApiOperation({
    summary: 'Take an order',
    description:
      "Dine-in, takeaway or delivery, as the outlet offers. It gets the next number of the business day, which is also the takeaway token. A delivery order needs the customer's name, mobile number and address. Items can be sent with it or added afterwards; nothing reaches the kitchen until the order is sent.",
  })
  @ApiResponse({ status: 201, standardSchema: orderSchema })
  @ApiResponse(INVALID)
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: createOrderSchema }) body: CreateOrderInput,
  ): Promise<Order> {
    return this.orders.create(auth, outletId, body);
  }
}

@ApiTags('Orders')
@Controller('orders/:id')
@RequirePermission('orders.manage')
@ApiResponse(FORBIDDEN)
@ApiResponse(MISSING)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @ApiOperation({
    summary: 'One order, with its items, kitchen tickets and timeline',
  })
  @ApiResponse(ORDER)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
  ): Promise<Order> {
    return this.orders.get(auth, id);
  }

  @Patch()
  @ApiOperation({
    summary: 'Change the table, guests, waiter, customer or notes of an order',
  })
  @ApiResponse(ORDER)
  @ApiResponse(INVALID)
  @ApiResponse(CLOSED)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
    @Body({ schema: updateOrderSchema }) body: UpdateOrderInput,
  ): Promise<Order> {
    return this.orders.update(auth, id, body);
  }

  @Post('items')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Add items to an order',
    description:
      'Each item must be on the outlet\'s menu for the order type and available. Its name, price and GST are copied. New items wait on the order, marked as not sent, until the next "send to kitchen".',
  })
  @ApiResponse(ORDER)
  @ApiResponse(INVALID)
  @ApiResponse(CLOSED)
  addItems(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
    @Body({ schema: addItemsSchema }) body: AddItemsInput,
  ): Promise<Order> {
    return this.orders.addItems(auth, id, body.items);
  }

  @Patch('items/:itemId')
  @ApiOperation({
    summary: 'Change the quantity or the note of an item',
    description:
      'Not yet sent: changed freely. Already sent: more of it becomes a new line for the next ticket; fewer needs a manager or owner and a reason, and the kitchen gets a cancellation ticket for the difference.',
  })
  @ApiResponse(ORDER)
  @ApiResponse(INVALID)
  @ApiResponse(CLOSED)
  updateItem(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
    @Param('itemId', { schema: orderItemIdSchema }) itemId: string,
    @Body({ schema: updateItemSchema }) body: UpdateItemInput,
  ): Promise<Order> {
    return this.orders.updateItem(auth, id, itemId, body);
  }

  @Delete('items/:itemId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take an item off an order',
    description:
      'Not yet sent: removed. Already sent: kept on the order as cancelled, with a reason, by a manager or owner; the kitchen gets a cancellation ticket.',
  })
  @ApiResponse(ORDER)
  @ApiResponse(INVALID)
  @ApiResponse(CLOSED)
  removeItem(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
    @Param('itemId', { schema: orderItemIdSchema }) itemId: string,
    @Body({ schema: removeItemSchema }) body: RemoveItemInput,
  ): Promise<Order> {
    return this.orders.removeItem(auth, id, itemId, body?.reason);
  }

  @Post('send')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Send the new items to the kitchen',
    description:
      'Makes one kitchen ticket (KOT) with the items not yet sent. Items already sent are never sent again. A ticket is never edited: later changes are new tickets.',
  })
  @ApiResponse(ORDER)
  @ApiResponse({
    status: 409,
    description: 'Nothing new to send, or the order cannot be changed.',
    standardSchema: apiErrorSchema,
  })
  send(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
  ): Promise<Order> {
    return this.orders.send(auth, id);
  }

  @Post('status')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Move an order on',
    description:
      'Sent → preparing → ready → served → completed. A takeaway or delivery order goes from ready straight to completed. An order is completed only when its bill is paid. Any other move is refused.',
  })
  @ApiResponse(ORDER)
  @ApiResponse(INVALID)
  @ApiResponse({
    status: 409,
    description: 'This move is not allowed from the current status.',
    standardSchema: apiErrorSchema,
  })
  status(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
    @Body({ schema: orderStatusSchema }) body: OrderStatusInput,
  ): Promise<Order> {
    return this.orders.moveTo(auth, id, body.status);
  }

  @Post('priority')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark an order urgent, or normal again',
    description: 'Urgent orders come first in the list and in the kitchen.',
  })
  @ApiResponse(ORDER)
  @ApiResponse(CLOSED)
  priority(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
    @Body({ schema: prioritySchema }) body: z.infer<typeof prioritySchema>,
  ): Promise<Order> {
    return this.orders.setPriority(auth, id, body.priority);
  }

  @Post('transfer')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Move a dine-in order to another table',
    description:
      'The new table must be free. The old table becomes free. Items, tickets and status do not change. A table that already has an order is refused: merge the two orders instead.',
  })
  @ApiResponse(ORDER)
  @ApiResponse(INVALID)
  @ApiResponse({
    status: 409,
    description: 'The table has an order being served (`TABLE_OCCUPIED`).',
    standardSchema: apiErrorSchema,
  })
  transfer(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
    @Body({ schema: transferSchema }) body: z.infer<typeof transferSchema>,
  ): Promise<Order> {
    return this.orders.transfer(auth, id, body.tableId);
  }

  @Post('merge')
  @HttpCode(200)
  @RequirePermission('billing.use')
  @ApiOperation({
    summary: 'Merge other orders into this one',
    description:
      'For people who bill: two tables that pay together. The items of the other orders move to this one, with their kitchen tickets; nothing is sent to the kitchen again. The other orders are kept, marked merged, and point to this one. All must be of the same kind, at this outlet, still being served, and without an issued bill. Draft bills are dropped: make the bill again from the merged order, and give any discount again.',
  })
  @ApiResponse(ORDER)
  @ApiResponse(INVALID)
  @ApiResponse(CLOSED)
  merge(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
    @Body({ schema: mergeSchema }) body: MergeInput,
  ): Promise<Order> {
    return this.orders.merge(auth, id, body.sourceIds);
  }

  @Post('split')
  @HttpCode(200)
  @RequirePermission('billing.use')
  @ApiOperation({
    summary: 'Move some items to a new order',
    description:
      'For people who bill: guests at one table who want separate bills. Send the items and how many of each to move; part of a quantity can go. The new order gets its own number, the same table, and a link back. Items keep their kitchen tickets. At least one item must stay. Returns the **new** order.',
  })
  @ApiResponse(ORDER)
  @ApiResponse(INVALID)
  @ApiResponse(CLOSED)
  split(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
    @Body({ schema: splitSchema }) body: SplitInput,
  ): Promise<Order> {
    return this.orders.split(auth, id, body.items);
  }

  @Post('bill')
  @HttpCode(200)
  @RequirePermission('billing.use')
  @ApiOperation({
    summary: 'Make the bill of an order',
    description:
      'For people who bill. The bill is a draft with the items of the order (the same thing asked for several times is one line). It is then discounted, issued, paid and printed like any bill, at `bill.id`. Everything on the order must have been sent to the kitchen first. While the bill is a draft it follows the order; once it is issued the items of the order are fixed. When the bill is paid and the food has gone out, the order is completed by itself.',
  })
  @ApiResponse(ORDER)
  @ApiResponse({
    status: 409,
    description:
      'The order has no items, has items not yet sent (`ORDER_HAS_UNSENT`), or cannot be changed.',
    standardSchema: apiErrorSchema,
  })
  bill(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
  ): Promise<Order> {
    return this.orders.bill(auth, id);
  }

  @Post('cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cancel an order',
    description:
      'The order is kept, with the reason. Before anything was sent to the kitchen, anyone who takes orders may cancel. After that only a manager or owner, and the kitchen gets a cancellation ticket. An order whose bill holds money cannot be cancelled: refund the bill.',
  })
  @ApiResponse(ORDER)
  @ApiResponse(INVALID)
  @ApiResponse(CLOSED)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: orderIdSchema }) id: string,
    @Body({ schema: cancelOrderSchema })
    body: z.infer<typeof cancelOrderSchema>,
  ): Promise<Order> {
    return this.orders.cancel(auth, id, body.reason);
  }
}

@ApiTags('Orders: tables')
@Controller()
@ApiResponse(FORBIDDEN)
@ApiResponse(MISSING)
export class TablesController {
  constructor(private readonly tables: TablesService) {}

  @Get('outlets/:outletId/tables')
  @RequirePermission('orders.manage')
  @ApiOperation({
    summary: 'The tables of an outlet',
    description:
      'Each with the orders being served at it; none means it is free.',
  })
  @ApiResponse({ status: 200, standardSchema: z.array(tableSchema) })
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<DiningTable[]> {
    return this.tables.list(auth, outletId);
  }

  @Post('outlets/:outletId/tables')
  @RequirePermission('restaurant.manage')
  @ApiOperation({ summary: 'Add a table' })
  @ApiResponse({ status: 201, standardSchema: tableSchema })
  @ApiResponse(INVALID)
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: createTableSchema }) body: CreateTableInput,
  ): Promise<DiningTable> {
    return this.tables.create(auth, outletId, body);
  }

  @Patch('tables/:id')
  @RequirePermission('restaurant.manage')
  @ApiOperation({
    summary: 'Change a table, or take it out of use',
    description:
      'A table with an order being served cannot be taken out of use.',
  })
  @ApiResponse({ status: 200, standardSchema: tableSchema })
  @ApiResponse(INVALID)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: tableIdSchema }) id: string,
    @Body({ schema: updateTableSchema }) body: UpdateTableInput,
  ): Promise<DiningTable> {
    return this.tables.update(auth, id, body);
  }
}

@ApiTags('Orders: customers')
@Controller('customers')
@RequirePermission('orders.manage')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @ApiOperation({
    summary: 'Find a customer',
    description:
      'By part of a mobile number or a name, at least two characters. Customers are shared by all outlets of the restaurant. At most ten are returned.',
  })
  @ApiResponse({ status: 200, standardSchema: z.array(customerSchema) })
  search(
    @Query({ schema: customerSearchQuery })
    query: z.infer<typeof customerSearchQuery>,
  ): Promise<Customer[]> {
    return this.customers.search(query.q);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save a customer',
    description:
      'A customer is known by their mobile number: saving a number that is already there updates that customer.',
  })
  @ApiResponse({ status: 200, standardSchema: customerSchema })
  @ApiResponse(INVALID)
  save(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createCustomerSchema }) body: CreateCustomerInput,
  ): Promise<Customer> {
    return this.customers.save(auth, body);
  }
}
