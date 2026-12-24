import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  CurrentAuth,
  Public,
  RequirePermission,
} from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException, apiErrorSchema } from '../common/api-error.js';
import { AllowedDuringMaintenance } from '../platform/platform.decorators.js';
import {
  idParam,
  pretendInput,
  type RefundInput,
  refundInput,
  type StartInput,
  startInput,
  tokenParam,
} from './online-payments.schemas.js';
import {
  type OnlinePaymentView,
  OnlinePaymentsService,
  type PayPage,
} from './online-payments.service.js';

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

@ApiTags('Billing: online payments')
@Controller('bills/:id/online-payments')
@RequirePermission('billing.use')
@ApiResponse(FORBIDDEN)
@ApiResponse(MISSING)
export class BillOnlinePaymentsController {
  constructor(private readonly payments: OnlinePaymentsService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Start an online payment for a bill',
    description:
      'Makes a payment at the gateway for exactly what the bill still owes (worked out here; no amount is accepted from the caller) and returns the link the customer pays at. A draft bill is issued first. A bill has one open payment at a time: asking again, with the same key or a new one, returns the open payment and makes nothing new at the gateway. The link is good for 15 minutes. The bill is marked paid only when the gateway confirms the money.',
  })
  @ApiResponse({ status: 200, description: 'The payment, with its link.' })
  @ApiResponse({
    status: 409,
    description:
      'The bill is paid or cancelled, or online payment is not set up (`ONLINE_PAYMENT_NOT_SET_UP`).',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: 502,
    description: 'The gateway did not answer. Nothing was started.',
    standardSchema: apiErrorSchema,
  })
  start(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: startInput }) body: StartInput,
  ): Promise<OnlinePaymentView> {
    return this.payments.start(auth, id, body.idempotencyKey);
  }

  @Get()
  @ApiOperation({
    summary: 'Every online payment tried on a bill',
    description:
      'Newest first: paid, failed, cancelled, run out of time and still open, each with its refunds. `needsReview` marks one a person must look at.',
  })
  @ApiResponse({ status: 200, description: 'The payments.' })
  async list(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<{ data: OnlinePaymentView[] }> {
    return { data: await this.payments.listForBill(auth, id) };
  }
}

@ApiTags('Billing: online payments')
@Controller('online-payments')
@RequirePermission('billing.use')
@ApiResponse(FORBIDDEN)
export class OnlinePaymentsController {
  constructor(private readonly payments: OnlinePaymentsService) {}

  @Get('availability')
  @ApiOperation({
    summary: 'Whether this restaurant can take online payments',
    description:
      'False, with the reason in plain words, until the payment gateway keys are saved under Connections.',
  })
  @ApiResponse({ status: 200, description: 'Available or not, and why.' })
  availability(
    @CurrentAuth() auth: AuthContext,
  ): Promise<{ available: boolean; reason: string | null; pretend: boolean }> {
    return this.payments.availability(auth.tenantId);
  }

  @Post(':id/check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ask the gateway where a payment stands',
    description:
      'For a payment or refund that is still open. The server asks the gateway and records the real result. This also happens by itself every few minutes.',
  })
  @ApiResponse({ status: 200, description: 'The payment as it now stands.' })
  @ApiResponse(MISSING)
  check(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<OnlinePaymentView> {
    return this.payments.check(auth, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Close an open payment link',
    description:
      'For when the customer pays another way. The gateway is asked first: if the money was already taken, the payment is marked paid instead.',
  })
  @ApiResponse({ status: 200, description: 'The payment as it now stands.' })
  @ApiResponse(MISSING)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<OnlinePaymentView> {
    return this.payments.cancel(auth, id);
  }

  @Post(':id/refunds')
  @HttpCode(200)
  @RequirePermission('billing.manage')
  @ApiOperation({
    summary: 'Refund an online payment',
    description:
      'For managers and owners. All of it or a part; several part refunds can never add up to more than was paid. Always with a reason and an `idempotencyKey`: the same key again is the same refund, and the gateway is asked only once. The refund starts as `pending` and shows on the bill as refunded only when the gateway confirms it.',
  })
  @ApiResponse({ status: 200, description: 'The payment with its refunds.' })
  @ApiResponse(MISSING)
  @ApiResponse({
    status: 409,
    description: 'The payment did not go through, or nothing is left on it.',
    standardSchema: apiErrorSchema,
  })
  refund(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: refundInput }) body: RefundInput,
  ): Promise<OnlinePaymentView> {
    return this.payments.refund(auth, id, body);
  }
}

/** Where the gateway tells us what happened. */
@ApiTags('Billing: online payments')
@Controller('online-payments')
export class OnlinePaymentWebhookController {
  constructor(private readonly payments: OnlinePaymentsService) {}

  @Post('webhook')
  @Public()
  @AllowedDuringMaintenance()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Messages from the payment gateway about customer payments',
    description:
      'Called by the gateway, not by a browser. The signature is checked against the exact bytes received, with the webhook secret of the restaurant the payment belongs to; a message that fails is rejected, changes nothing and is logged. The same message twice is handled once. A message about a payment we do not know is logged and answered with 200, so the gateway does not keep sending it.',
  })
  @ApiResponse({ status: 200, description: 'Handled (or already handled).' })
  @ApiResponse({
    status: 401,
    description: 'The signature is wrong.',
    standardSchema: apiErrorSchema,
  })
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-payment-signature') signature: string | undefined,
  ): Promise<{ outcome: string }> {
    // The signature covers the bytes as they arrived, not a re-written copy.
    const raw = req.rawBody?.toString('utf8') ?? JSON.stringify(req.body ?? {});
    const outcome = await this.payments.webhook(raw, signature);
    if (outcome === 'bad_signature')
      throw new ApiException(
        401,
        'BAD_SIGNATURE',
        'The signature is not valid.',
      );
    return { outcome };
  }
}

/** The page a customer pays at. No sign-in: the link itself is the key. */
@ApiTags('Billing: online payments')
@Controller('pay')
export class PayPageController {
  constructor(private readonly payments: OnlinePaymentsService) {}

  @Get(':token')
  @Public()
  @ApiOperation({
    summary: 'What the customer sees for a payment link',
    description:
      'The restaurant, the bill number, the amount and where the payment stands. While it is open, also what the browser needs to open the gateway page: the public key id and the order id, never a secret.',
  })
  @ApiResponse({ status: 200, description: 'The payment.' })
  @ApiResponse({
    status: 404,
    description: 'The link is not valid.',
    standardSchema: apiErrorSchema,
  })
  page(
    @Param('token', { schema: tokenParam }) token: string,
  ): Promise<PayPage> {
    return this.payments.payPage(token);
  }

  @Post(':token/retry')
  @Public()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Try again after a payment failed',
    description:
      'Starts a fresh payment for the same bill and returns its link. No second bill or order is made. Refused when the bill is already paid.',
  })
  @ApiResponse({ status: 200, description: 'The link to pay at.' })
  retry(
    @Param('token', { schema: tokenParam }) token: string,
  ): Promise<{ token: string }> {
    return this.payments.retry(token);
  }

  @Post(':token/cancel')
  @Public()
  @HttpCode(200)
  @ApiOperation({
    summary: 'The customer gave up on the payment',
    description:
      'The gateway is asked first: if the money was already taken, the payment is marked paid instead.',
  })
  @ApiResponse({ status: 200, description: 'The payment as it now stands.' })
  cancel(
    @Param('token', { schema: tokenParam }) token: string,
  ): Promise<PayPage> {
    return this.payments.cancelByCustomer(token);
  }

  @Post(':token/pretend')
  @Public()
  @HttpCode(200)
  @ApiOperation({
    summary: 'The pretend bank page (stand-in gateway only)',
    description:
      'Only exists while the stand-in gateway is in use; with a real gateway it answers 404. Plays the part of the customer paying or the payment failing. No money moves.',
  })
  @ApiResponse({ status: 200, description: 'The payment as it now stands.' })
  pretend(
    @Param('token', { schema: tokenParam }) token: string,
    @Body({ schema: pretendInput }) body: { outcome: 'succeeded' | 'failed' },
  ): Promise<PayPage> {
    return this.payments.pretend(token, body.outcome);
  }
}
