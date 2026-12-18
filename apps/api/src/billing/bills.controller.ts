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
import { z } from 'zod';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { API_ERROR_EXAMPLE, apiErrorSchema } from '../common/api-error.js';
import type { Paginated } from '../common/pagination.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import {
  type AddLineInput,
  addLineSchema,
  type Bill,
  type BillSummary,
  type BillingSetup,
  billingSetupSchema,
  billIdSchema,
  billSchema,
  billSummarySchema,
  type CancelBillInput,
  type CreateBillInput,
  cancelBillSchema,
  createBillSchema,
  type BillHistoryQuery,
  type BillHistoryRow,
  billHistoryQuery,
  billHistoryRowSchema,
  cashierSchema,
  type DiscountInput,
  type RefundInput,
  refundSchema,
  type PaymentInput,
  type PrintResult,
  printResultSchema,
  paymentSchema,
  discountSchema,
  lineIdSchema,
  type RemoveLineInput,
  removeLineSchema,
  type ServiceChargeInput,
  serviceChargeSchema,
  type UpdateBillInput,
  type UpdateLineInput,
  updateBillSchema,
  updateLineSchema,
} from './bills.schemas.js';
import { BillsService } from './bills.service.js';
import { BillHistoryService } from './bill-history.service.js';
import { PaymentsService } from './payments.service.js';
import { RefundsService } from './refunds.service.js';

const INVALID = {
  status: 400,
  description: 'Invalid value, with one entry per field. Nothing is saved.',
  standardSchema: apiErrorSchema,
  example: API_ERROR_EXAMPLE,
};
const FORBIDDEN = {
  status: 403,
  description:
    'The role may not bill, the person is not assigned to this outlet, or the action needs a manager or owner.',
  standardSchema: apiErrorSchema,
};
const MISSING = {
  status: 404,
  description: 'Not in this restaurant.',
  standardSchema: apiErrorSchema,
};
const NOT_EDITABLE = {
  status: 409,
  description: 'The bill has been issued or cancelled and cannot be changed.',
  standardSchema: apiErrorSchema,
};
const BILL = { status: 200, standardSchema: billSchema };

@ApiTags('Billing: bills')
@Controller('outlets/:outletId/bills')
@RequirePermission('billing.use')
@ApiResponse(FORBIDDEN)
@ApiResponse(MISSING)
export class OutletBillsController {
  constructor(
    private readonly bills: BillsService,
    private readonly history: BillHistoryService,
  ) {}

  @Get('history')
  @ApiOperation({
    summary: 'Every bill of an outlet',
    description:
      'Newest first, with paging. Drafts, paid, cancelled and refunded bills are all included; nothing is ever removed. `from` and `to` are business days. `status`: `draft`, `unpaid`, `part_paid`, `paid`, `refunded` (any money given back) or `cancelled`. `q` matches part of a bill number, a table or a customer. Everyone who bills at the outlet sees all its bills.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.object({
      data: z.array(billHistoryRowSchema),
      meta: z.object({
        page: z.number().int(),
        pageSize: z.number().int(),
        total: z.number().int(),
        totalPages: z.number().int(),
      }),
    }),
  })
  @ApiResponse(INVALID)
  listHistory(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: billHistoryQuery }) query: BillHistoryQuery,
  ): Promise<Paginated<BillHistoryRow>> {
    return this.history.list(auth, outletId, query);
  }

  @Get('cashiers')
  @ApiOperation({
    summary: 'The people who have billed at an outlet',
    description: 'For the "cashier" filter of the billing history.',
  })
  @ApiResponse({ status: 200, standardSchema: z.array(cashierSchema) })
  cashiers(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<{ id: string; name: string }[]> {
    return this.history.cashiers(auth, outletId);
  }

  @Get()
  @ApiOperation({
    summary: 'The open bills of an outlet',
    description: 'Bills still being made or waiting for payment, oldest first.',
  })
  @ApiResponse({ status: 200, standardSchema: z.array(billSummarySchema) })
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<BillSummary[]> {
    return this.bills.listOpen(auth, outletId);
  }

  @Get('setup')
  @ApiOperation({
    summary: 'How this outlet bills',
    description:
      'The order types it takes, its service charge, how GST is charged and the discount limit of the person asking.',
  })
  @ApiResponse({ status: 200, standardSchema: billingSetupSchema })
  setup(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<BillingSetup> {
    return this.bills.setup(auth, outletId);
  }

  @Post()
  @ApiOperation({
    summary: 'Start a bill',
    description:
      'A draft for one order type the outlet offers. Items are added to it next.',
  })
  @ApiResponse({ status: 201, standardSchema: billSchema })
  @ApiResponse(INVALID)
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: createBillSchema }) body: CreateBillInput,
  ): Promise<Bill> {
    return this.bills.create(auth, outletId, body);
  }
}

@ApiTags('Billing: bills')
@Controller('bills/:id')
@RequirePermission('billing.use')
@ApiResponse(FORBIDDEN)
@ApiResponse(MISSING)
export class BillsController {
  constructor(
    private readonly bills: BillsService,
    private readonly payments: PaymentsService,
    private readonly refunds: RefundsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'One bill, with its items and amounts',
    description:
      'All amounts are in paise and are worked out by the server: item discounts, then the bill discount, then the service charge, then GST, then rounding.',
  })
  @ApiResponse(BILL)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
  ): Promise<Bill> {
    return this.bills.get(auth, id);
  }

  @Patch()
  @ApiOperation({
    summary: 'Change the order type, table or customer of a draft bill',
    description:
      'The order type can change only while the bill has no items, because each order type has its own menu and prices.',
  })
  @ApiResponse(BILL)
  @ApiResponse(INVALID)
  @ApiResponse(NOT_EDITABLE)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
    @Body({ schema: updateBillSchema }) body: UpdateBillInput,
  ): Promise<Bill> {
    return this.bills.update(auth, id, body);
  }

  @Post('lines')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Add an item to a bill',
    description:
      "The item must be on the outlet's menu for the bill's order type and available. Its name, price and GST rate are copied onto the bill. The same item with the same size and add-ons adds to the quantity of the line already there.",
  })
  @ApiResponse(BILL)
  @ApiResponse(INVALID)
  @ApiResponse({
    status: 409,
    description:
      'The item is sold out or not served now, or the bill cannot be changed.',
    standardSchema: apiErrorSchema,
  })
  addLine(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
    @Body({ schema: addLineSchema }) body: AddLineInput,
  ): Promise<Bill> {
    return this.bills.addLine(auth, id, body);
  }

  @Patch('lines/:lineId')
  @ApiOperation({
    summary: 'Change the quantity or the discount of an item on a bill',
    description:
      'Quantity is a whole number from 1. A discount is a percentage (in hundredths of a percent) or an amount in paise, with a reason; `discount: null` removes it. A cashier may discount up to 10% of the bill in total.',
  })
  @ApiResponse(BILL)
  @ApiResponse(INVALID)
  @ApiResponse(NOT_EDITABLE)
  updateLine(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
    @Param('lineId', { schema: lineIdSchema }) lineId: string,
    @Body({ schema: updateLineSchema }) body: UpdateLineInput,
  ): Promise<Bill> {
    return this.bills.updateLine(auth, id, lineId, body);
  }

  @Delete('lines/:lineId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take an item off a bill',
    description:
      'An item not yet sent to the kitchen is simply removed. One that was sent is kept as a void, needs a reason, and can only be voided by a manager or owner.',
  })
  @ApiResponse(BILL)
  @ApiResponse(INVALID)
  @ApiResponse(NOT_EDITABLE)
  removeLine(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
    @Param('lineId', { schema: lineIdSchema }) lineId: string,
    @Body({ schema: removeLineSchema }) body: RemoveLineInput,
  ): Promise<Bill> {
    return this.bills.removeLine(auth, id, lineId, body?.reason);
  }

  @Put('discount')
  @ApiOperation({
    summary: 'Set the discount on the whole bill',
    description:
      'It is spread over the items in proportion, so the GST of each stays right. It can be used together with item discounts.',
  })
  @ApiResponse(BILL)
  @ApiResponse(INVALID)
  @ApiResponse(NOT_EDITABLE)
  setDiscount(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
    @Body({ schema: discountSchema }) body: DiscountInput,
  ): Promise<Bill> {
    return this.bills.setDiscount(auth, id, body);
  }

  @Delete('discount')
  @HttpCode(200)
  @ApiOperation({ summary: 'Remove the discount on the whole bill' })
  @ApiResponse(BILL)
  @ApiResponse(NOT_EDITABLE)
  removeDiscount(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
  ): Promise<Bill> {
    return this.bills.setDiscount(auth, id, null);
  }

  @Put('service-charge')
  @ApiOperation({
    summary: 'Take the service charge off a bill, or put it back',
    description:
      'A guest may ask for the service charge to be removed. Removing it needs a reason and is recorded.',
  })
  @ApiResponse(BILL)
  @ApiResponse(INVALID)
  @ApiResponse(NOT_EDITABLE)
  setServiceCharge(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
    @Body({ schema: serviceChargeSchema }) body: ServiceChargeInput,
  ): Promise<Bill> {
    return this.bills.setServiceCharge(auth, id, body.apply, body.reason);
  }

  @Post('finalise')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Issue the bill',
    description:
      "Gives the bill its number (prefix, financial year, running number: `BAN-2627-000123`) and fixes its items, amounts and the seller's details. A regular GST outlet issues a tax invoice, a composition outlet a bill of supply, an unregistered outlet a plain bill. Asking again returns the same bill; it never takes a second number.",
  })
  @ApiResponse(BILL)
  @ApiResponse({
    status: 409,
    description:
      'The bill has no items, was cancelled, or its number cannot be made (prefix clash).',
    standardSchema: apiErrorSchema,
  })
  finalise(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
  ): Promise<Bill> {
    return this.bills.finalise(auth, id);
  }

  @Post('payments')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Record a payment on a bill',
    description:
      'One part of the payment: cash, card or UPI. A draft is issued first, in the same step. Cash: send `tenderedPaise`; what is over the amount due comes back as `changePaise`, and the cash register must be open. Card or UPI: send `amountPaise`, at most what is still due. The bill is `partially_paid` until the parts add up, then `paid`. Send a new `idempotencyKey` (UUID) for each attempt: the same key never records a second payment.',
  })
  @ApiResponse(BILL)
  @ApiResponse(INVALID)
  @ApiResponse({
    status: 409,
    description:
      'The bill is already paid or cancelled, or the cash register is closed (`CASH_REGISTER_CLOSED`).',
    standardSchema: apiErrorSchema,
  })
  pay(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
    @Body({ schema: paymentSchema }) body: PaymentInput,
  ): Promise<Bill> {
    return this.payments.pay(auth, id, body);
  }

  @Post('prints')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Record that a bill is being printed',
    description:
      'Call this before printing. A bill is printed as an original once for each state it has been in: when issued, after each payment or refund, when cancelled. Printing it again in the same state comes back with `duplicate: true` and must be printed with a "Duplicate" mark. The bill, its amounts and its number never change: what is printed is always the bill as it was issued. Every print is kept with who and when. A draft cannot be printed: issue it first.',
  })
  @ApiResponse({ status: 200, standardSchema: printResultSchema })
  @ApiResponse({
    status: 409,
    description: 'The bill has not been issued yet.',
    standardSchema: apiErrorSchema,
  })
  print(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
  ): Promise<PrintResult> {
    return this.bills.recordPrint(auth, id);
  }

  @Post('refunds')
  @HttpCode(200)
  @RequirePermission('billing.manage')
  @ApiOperation({
    summary: 'Refund money on a bill',
    description:
      'For managers and owners. A refund is a new record; the bill and its payments are not changed. Send `amountPaise`, or `items` (the amount is then worked out from them, GST included). The money goes back by a method the bill was paid with, and no more than was paid by it. Cash comes out of the open cash register. Card and UPI refunds are only recorded here; the money is returned outside this system. Always with a reason and an `idempotencyKey`.',
  })
  @ApiResponse(BILL)
  @ApiResponse(INVALID)
  @ApiResponse({
    status: 409,
    description:
      'Nothing is left to refund, the bill is cancelled, the cash register is closed or holds too little cash.',
    standardSchema: apiErrorSchema,
  })
  refund(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
    @Body({ schema: refundSchema }) body: RefundInput,
  ): Promise<Bill> {
    return this.refunds.refund(auth, id, body);
  }

  @Post('cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cancel a bill',
    description:
      'The bill is kept, marked cancelled, with the reason; an issued bill keeps its number, which is never used again. A draft can be cancelled by anyone who bills. An issued bill only by a manager or owner, and only when no money is held against it: refund the payments first (`BILL_HAS_PAYMENTS`).',
  })
  @ApiResponse(BILL)
  @ApiResponse(INVALID)
  @ApiResponse(NOT_EDITABLE)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: billIdSchema }) id: string,
    @Body({ schema: cancelBillSchema }) body: CancelBillInput,
  ): Promise<Bill> {
    return this.bills.cancel(auth, id, body.reason);
  }
}
