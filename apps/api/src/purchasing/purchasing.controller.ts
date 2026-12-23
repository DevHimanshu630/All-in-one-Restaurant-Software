import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { apiErrorSchema } from '../common/api-error.js';
import { itemIdSchema } from '../inventory/inventory.schemas.js';
import { reasonSchema, type ReasonInput } from '../recipes/recipes.schemas.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import {
  type ContactInput,
  type ConvertInput,
  type CreateSupplierInput,
  contactIdSchema,
  contactSchema,
  convertSchema,
  createSupplierSchema,
  type DecisionInput,
  decisionSchema,
  type OrderInput,
  type OrdersQuery,
  orderIdSchema,
  orderSchema,
  ordersQuery,
  type RejectInput,
  type RequisitionInput,
  type RequisitionsQuery,
  rejectSchema,
  requisitionIdSchema,
  requisitionSchema,
  requisitionsQuery,
  type SendInput,
  type SuppliersQuery,
  sendSchema,
  supplierIdSchema,
  suppliersQuery,
  type UpdateContactInput,
  type UpdateSupplierInput,
  updateContactSchema,
  updateSupplierSchema,
} from './purchasing.schemas.js';
import { RequisitionsService } from './requisitions.service.js';
import { SuppliersService } from './suppliers.service.js';
import { RequireFeature } from '../subscriptions/subscription.decorators.js';

const MISSING = {
  status: 404,
  description: 'Not found in this restaurant.',
  standardSchema: apiErrorSchema,
};
const CONFLICT = (description: string) => ({
  status: 409,
  description,
  standardSchema: apiErrorSchema,
});
/** Whoever records a purchase needs to pick the supplier. */
const SEE_SUPPLIERS = ['purchasing.manage', 'inventory.manage'] as const;
const REQUESTS = ['purchasing.request', 'purchasing.manage'] as const;
const SEE_ORDERS = ['purchasing.manage', 'purchasing.approve'] as const;

@ApiTags('Purchasing')
@Controller('purchasing')
@RequireFeature('purchasing')
export class PurchasingController {
  constructor(
    private readonly suppliers: SuppliersService,
    private readonly requisitions: RequisitionsService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  // --- Suppliers ------------------------------------------------------------

  @Get('suppliers')
  @RequirePermission(...SEE_SUPPLIERS)
  @ApiOperation({
    summary: 'List suppliers',
    description: 'Suppliers belong to the restaurant: every outlet uses them.',
  })
  listSuppliers(@Query({ schema: suppliersQuery }) query: SuppliersQuery) {
    return this.suppliers.list(query);
  }

  @Post('suppliers')
  @RequirePermission('purchasing.manage')
  @ApiOperation({ summary: 'Add a supplier' })
  @ApiResponse(
    CONFLICT('`SUPPLIER_EXISTS`: another supplier has the code or the GSTIN.'),
  )
  createSupplier(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createSupplierSchema }) body: CreateSupplierInput,
  ) {
    return this.suppliers.create(auth, body);
  }

  @Get('suppliers/:supplierId')
  @RequirePermission(...SEE_SUPPLIERS)
  @ApiOperation({ summary: 'One supplier with its contacts' })
  @ApiResponse(MISSING)
  supplier(
    @Param('supplierId', { schema: supplierIdSchema }) supplierId: string,
  ) {
    return this.suppliers.get(supplierId);
  }

  @Patch('suppliers/:supplierId')
  @RequirePermission('purchasing.manage')
  @ApiOperation({
    summary: 'Change a supplier, or switch it off or on',
    description:
      'Documents already made keep the details they were made with. A supplier that is switched off cannot be chosen for a new order.',
  })
  @ApiResponse(MISSING)
  @ApiResponse(CONFLICT('`SUPPLIER_EXISTS`'))
  updateSupplier(
    @CurrentAuth() auth: AuthContext,
    @Param('supplierId', { schema: supplierIdSchema }) supplierId: string,
    @Body({ schema: updateSupplierSchema }) body: UpdateSupplierInput,
  ) {
    return this.suppliers.update(auth, supplierId, body);
  }

  @Delete('suppliers/:supplierId')
  @HttpCode(204)
  @RequirePermission('purchasing.manage')
  @ApiOperation({ summary: 'Delete a supplier that has no purchase records' })
  @ApiResponse(CONFLICT('`SUPPLIER_HAS_RECORDS`: switch it off instead.'))
  removeSupplier(
    @CurrentAuth() auth: AuthContext,
    @Param('supplierId', { schema: supplierIdSchema }) supplierId: string,
  ) {
    return this.suppliers.remove(auth, supplierId);
  }

  @Post('suppliers/:supplierId/contacts')
  @RequirePermission('purchasing.manage')
  @ApiOperation({ summary: 'Add a contact person' })
  addContact(
    @CurrentAuth() auth: AuthContext,
    @Param('supplierId', { schema: supplierIdSchema }) supplierId: string,
    @Body({ schema: contactSchema }) body: ContactInput,
  ) {
    return this.suppliers.addContact(auth, supplierId, body);
  }

  @Patch('suppliers/:supplierId/contacts/:contactId')
  @RequirePermission('purchasing.manage')
  @ApiOperation({
    summary: 'Change a contact person',
    description:
      'Marking one as primary, or as the one who receives purchase orders, takes that mark from the contact who had it.',
  })
  updateContact(
    @CurrentAuth() auth: AuthContext,
    @Param('supplierId', { schema: supplierIdSchema }) supplierId: string,
    @Param('contactId', { schema: contactIdSchema }) contactId: string,
    @Body({ schema: updateContactSchema }) body: UpdateContactInput,
  ) {
    return this.suppliers.updateContact(auth, supplierId, contactId, body);
  }

  @Delete('suppliers/:supplierId/contacts/:contactId')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  @ApiOperation({ summary: 'Remove a contact person' })
  removeContact(
    @CurrentAuth() auth: AuthContext,
    @Param('supplierId', { schema: supplierIdSchema }) supplierId: string,
    @Param('contactId', { schema: contactIdSchema }) contactId: string,
  ) {
    return this.suppliers.removeContact(auth, supplierId, contactId);
  }

  // --- Purchase requests ----------------------------------------------------

  @Get('requests/:requisitionId')
  @RequirePermission(...REQUESTS)
  @ApiOperation({ summary: 'One purchase request with its lines' })
  @ApiResponse(MISSING)
  request(
    @CurrentAuth() auth: AuthContext,
    @Param('requisitionId', { schema: requisitionIdSchema }) id: string,
  ) {
    return this.requisitions.get(auth, id);
  }

  @Put('requests/:requisitionId')
  @RequirePermission(...REQUESTS)
  @ApiOperation({
    summary: 'Change a purchase request',
    description:
      'Only its maker, and only while it is a draft or was rejected.',
  })
  @ApiResponse(CONFLICT('`REQUEST_NOT_EDITABLE`'))
  updateRequest(
    @CurrentAuth() auth: AuthContext,
    @Param('requisitionId', { schema: requisitionIdSchema }) id: string,
    @Body({ schema: requisitionSchema }) body: RequisitionInput,
  ) {
    return this.requisitions.update(auth, id, body);
  }

  @Post('requests/:requisitionId/submit')
  @HttpCode(200)
  @RequirePermission(...REQUESTS)
  @ApiOperation({ summary: 'Send a purchase request for a decision' })
  submitRequest(
    @CurrentAuth() auth: AuthContext,
    @Param('requisitionId', { schema: requisitionIdSchema }) id: string,
  ) {
    return this.requisitions.submit(auth, id);
  }

  @Post('requests/:requisitionId/approve')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  @ApiOperation({ summary: 'Approve a purchase request' })
  @ApiResponse(CONFLICT('`REQUEST_NOT_WAITING`'))
  approveRequest(
    @CurrentAuth() auth: AuthContext,
    @Param('requisitionId', { schema: requisitionIdSchema }) id: string,
    @Body({ schema: decisionSchema }) body: DecisionInput,
  ) {
    return this.requisitions.decide(auth, id, true, body.note ?? null);
  }

  @Post('requests/:requisitionId/reject')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  @ApiOperation({ summary: 'Reject a purchase request, saying why' })
  @ApiResponse(CONFLICT('`REQUEST_NOT_WAITING`'))
  rejectRequest(
    @CurrentAuth() auth: AuthContext,
    @Param('requisitionId', { schema: requisitionIdSchema }) id: string,
    @Body({ schema: rejectSchema }) body: RejectInput,
  ) {
    return this.requisitions.decide(auth, id, false, body.note);
  }

  @Post('requests/:requisitionId/convert')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  @ApiOperation({
    summary: 'Make a purchase order from an approved request',
    description:
      'Creates a draft order with the same items and quantities, at the last price paid. A request becomes an order once.',
  })
  @ApiResponse(CONFLICT('`REQUEST_NOT_APPROVED`, `REQUEST_CONVERTED`'))
  convertRequest(
    @CurrentAuth() auth: AuthContext,
    @Param('requisitionId', { schema: requisitionIdSchema }) id: string,
    @Body({ schema: convertSchema }) body: ConvertInput,
  ) {
    return this.requisitions.convert(auth, id, body.supplierId);
  }

  // --- Purchase orders ------------------------------------------------------

  @Get('orders/:orderId')
  @RequirePermission(...SEE_ORDERS)
  @ApiOperation({ summary: 'One purchase order with its lines and history' })
  @ApiResponse(MISSING)
  order(
    @CurrentAuth() auth: AuthContext,
    @Param('orderId', { schema: orderIdSchema }) id: string,
  ) {
    return this.orders.get(auth, id);
  }

  @Get('orders/:orderId/pdf')
  @RequirePermission(...SEE_ORDERS)
  @ApiOperation({ summary: 'The purchase order as a PDF' })
  @ApiResponse(MISSING)
  async orderPdf(
    @CurrentAuth() auth: AuthContext,
    @Param('orderId', { schema: orderIdSchema }) id: string,
  ) {
    const { filename, buffer } = await this.orders.pdf(auth, id);
    return new Response(new Uint8Array(buffer), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `inline; filename="${filename}"`,
        'cache-control': 'private, no-store',
      },
    });
  }

  @Put('orders/:orderId')
  @RequirePermission('purchasing.manage')
  @ApiOperation({
    summary: 'Change a purchase order',
    description: 'Only while it is a draft or was rejected.',
  })
  @ApiResponse(CONFLICT('`ORDER_NOT_EDITABLE`'))
  updateOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('orderId', { schema: orderIdSchema }) id: string,
    @Body({ schema: orderSchema }) body: OrderInput,
  ) {
    return this.orders.update(auth, id, body);
  }

  @Post('orders/:orderId/submit')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  @ApiOperation({ summary: 'Send a purchase order for approval' })
  submitOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('orderId', { schema: orderIdSchema }) id: string,
  ) {
    return this.orders.submit(auth, id);
  }

  @Post('orders/:orderId/approve')
  @HttpCode(200)
  @RequirePermission('purchasing.approve')
  @ApiOperation({
    summary: 'Approve a purchase order',
    description:
      'An order above the outlet approval limit can be approved by the owner only.',
  })
  @ApiResponse({
    status: 403,
    description: '`APPROVAL_LIMIT`: above what this person may approve.',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse(CONFLICT('`ORDER_NOT_WAITING`'))
  approveOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('orderId', { schema: orderIdSchema }) id: string,
    @Body({ schema: decisionSchema }) body: DecisionInput,
  ) {
    return this.orders.decide(auth, id, true, body.note ?? null);
  }

  @Post('orders/:orderId/reject')
  @HttpCode(200)
  @RequirePermission('purchasing.approve')
  @ApiOperation({ summary: 'Reject a purchase order, saying why' })
  @ApiResponse(CONFLICT('`ORDER_NOT_WAITING`'))
  rejectOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('orderId', { schema: orderIdSchema }) id: string,
    @Body({ schema: rejectSchema }) body: RejectInput,
  ) {
    return this.orders.decide(auth, id, false, body.note);
  }

  @Post('orders/:orderId/reopen')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  @ApiOperation({
    summary: 'Take an order back to a draft',
    description:
      'For an order that is waiting or approved and has to change. It needs approval again afterwards.',
  })
  @ApiResponse(CONFLICT('`ORDER_NOT_EDITABLE`'))
  reopenOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('orderId', { schema: orderIdSchema }) id: string,
  ) {
    return this.orders.reopen(auth, id);
  }

  @Post('orders/:orderId/send')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  @ApiOperation({
    summary: 'Send an approved order to the supplier',
    description:
      'By email with the PDF attached, to the supplier contact for purchase orders unless another address is given; or `channel: other` to record that it was handed over another way. An order can be sent again; every sending is recorded.',
  })
  @ApiResponse(CONFLICT('`ORDER_NOT_APPROVED`'))
  @ApiResponse({
    status: 502,
    description: '`EMAIL_FAILED`: the order is not marked as sent.',
    standardSchema: apiErrorSchema,
  })
  sendOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('orderId', { schema: orderIdSchema }) id: string,
    @Body({ schema: sendSchema }) body: SendInput,
  ) {
    return this.orders.send(auth, id, body);
  }

  @Post('orders/:orderId/cancel')
  @HttpCode(200)
  @RequirePermission('purchasing.manage')
  @ApiOperation({ summary: 'Cancel a purchase order' })
  @ApiResponse(CONFLICT('`ORDER_CANCELLED`'))
  cancelOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('orderId', { schema: orderIdSchema }) id: string,
    @Body({ schema: reasonSchema }) body: ReasonInput,
  ) {
    return this.orders.cancel(auth, id, body.reason);
  }
}

@ApiTags('Purchasing')
@Controller('outlets/:outletId/purchasing')
@RequireFeature('purchasing')
export class OutletPurchasingController {
  constructor(
    private readonly requisitions: RequisitionsService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  @Get('requests')
  @RequirePermission(...REQUESTS)
  @ApiOperation({
    summary: 'List purchase requests',
    description:
      'Someone who can only ask sees their own requests. Someone who decides sees every request that was sent.',
  })
  requests(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: requisitionsQuery }) query: RequisitionsQuery,
  ) {
    return this.requisitions.list(auth, outletId, query);
  }

  @Get('requests/suggestions')
  @RequirePermission(...REQUESTS)
  @ApiOperation({
    summary: 'Items that are low, with how much to ask for',
  })
  suggestions(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ) {
    return this.requisitions.suggestions(auth, outletId);
  }

  @Post('requests')
  @RequirePermission(...REQUESTS)
  @ApiOperation({
    summary: 'Ask for items to be bought',
    description: 'A request changes no stock.',
  })
  createRequest(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: requisitionSchema }) body: RequisitionInput,
  ) {
    return this.requisitions.create(auth, outletId, body);
  }

  @Get('orders')
  @RequirePermission(...SEE_ORDERS)
  @ApiOperation({ summary: 'List purchase orders' })
  listOrders(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: ordersQuery }) query: OrdersQuery,
  ) {
    return this.orders.list(auth, outletId, query);
  }

  @Get('orders/last-price')
  @RequirePermission('purchasing.manage')
  @ApiOperation({
    summary: 'What was last paid for an item',
    description: 'For one of the given unit, before GST. 0 when never bought.',
  })
  async lastPrice(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query('itemId', { schema: itemIdSchema }) itemId: string,
    @Query('unit') unit: string,
  ) {
    return this.orders.lastPriceFor(auth, outletId, itemId, unit ?? '');
  }

  @Post('orders')
  @RequirePermission('purchasing.manage')
  @ApiOperation({
    summary: 'Create a purchase order',
    description:
      'Numbered PO/financial year/running number for the whole restaurant. Creating an order changes no stock.',
  })
  createOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: orderSchema }) body: OrderInput,
  ) {
    return this.orders.create(auth, outletId, body);
  }
}
