import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  type RawBodyRequest,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  AllowedBeforePasswordChange,
  CurrentAuth,
  Public,
  RequirePermission,
} from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException, apiErrorSchema } from '../common/api-error.js';
import type { Paginated } from '../common/pagination.js';
import type { BillingCycle } from '../database/types.js';
import { AllowedDuringMaintenance } from '../platform/platform.decorators.js';
import { type Entitlements, FEATURES, LIMITS } from './entitlements.js';
import { EntitlementsService } from './entitlements.service.js';
import { type Checkout, PaymentsService } from './payments.service.js';
import type { Plan } from './plans.service.js';
import { AllowedWhenReadOnly } from './subscription.decorators.js';
import {
  billingInput,
  cancelInput,
  type ChoiceInput,
  choiceInput,
  invoicesQuery,
  payInput,
  simulateInput,
} from './subscriptions.schemas.js';
import {
  type BillingDetails,
  type ChangePreview,
  type InvoiceListItem,
  SubscriptionsService,
  type SubscriptionView,
} from './subscriptions.service.js';

const idParam = z.uuid({ error: 'Invalid id.' });
const forbidden = {
  status: 403,
  description: 'Only the owner manages the subscription.',
  standardSchema: apiErrorSchema,
};

/** What is on offer, for the sign-up and pricing pages. */
@ApiTags('Subscription')
@Controller()
export class PlansPublicController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get('plans')
  @Public()
  @ApiOperation({
    summary: 'The plans a restaurant can choose',
    description:
      'Needs no sign-in. Active plans only, with their prices (before GST) and what they include.',
  })
  @ApiResponse({
    status: 200,
    description:
      'The plans, in display order, and the names of what a plan can include.',
  })
  async plans(): Promise<{
    data: Plan[];
    features: typeof FEATURES;
    limits: typeof LIMITS;
  }> {
    const plans = await this.subscriptions.choices();
    // How many restaurants are on a plan is the platform's business, not the public's.
    return {
      data: plans.map((plan) => ({ ...plan, subscribers: 0 })),
      features: FEATURES,
      limits: LIMITS,
    };
  }
}

@ApiTags('Subscription')
@Controller('entitlements')
export class EntitlementsController {
  constructor(private readonly entitlements: EntitlementsService) {}

  @Get()
  @AllowedBeforePasswordChange()
  @ApiOperation({
    summary: 'What this restaurant may use right now',
    description:
      'For everyone signed in: the features and limits of the plan, and whether the restaurant is read-only. The web app uses it to hide what is not in the plan; the server enforces it either way.',
  })
  @ApiResponse({
    status: 200,
    description: 'The plan, its features and limits, and the access level.',
  })
  mine(@CurrentAuth() auth: AuthContext): Promise<Entitlements> {
    return this.entitlements.for(auth.tenantId);
  }
}

@ApiTags('Subscription')
@Controller('subscription')
@RequirePermission('subscription.manage')
@AllowedWhenReadOnly()
export class SubscriptionController {
  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly payments: PaymentsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'This restaurant’s subscription' })
  @ApiResponse({
    status: 200,
    description: 'Plan, status, dates, what is included and what is used.',
  })
  @ApiResponse(forbidden)
  view(@CurrentAuth() auth: AuthContext): Promise<SubscriptionView> {
    return this.subscriptions.view(auth);
  }

  @Put('billing-details')
  @ApiOperation({
    summary: 'Who the invoices are made out to',
    description:
      'Legal name and state are needed before the first invoice. A GSTIN is optional and must belong to the state.',
  })
  @ApiResponse({ status: 200, description: 'The stored details.' })
  @ApiResponse({ status: 400, standardSchema: apiErrorSchema })
  @ApiResponse(forbidden)
  saveBilling(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: billingInput }) input: BillingDetails,
  ): Promise<BillingDetails> {
    return this.subscriptions.saveBilling(auth, input);
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'What choosing a plan would mean',
    description:
      'Whether it is paid today or applied at the renewal, what it costs, what the restaurant has more of than the plan allows, and which parts of the product it would lose. Changes nothing.',
  })
  @ApiResponse({ status: 200, description: 'The preview.' })
  @ApiResponse(forbidden)
  preview(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: choiceInput }) input: ChoiceInput,
  ): Promise<ChangePreview> {
    return this.subscriptions.preview(
      auth,
      input.planCode,
      input.cycle as BillingCycle,
    );
  }

  @Post('checkout')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Choose a plan and start paying for it',
    description:
      'For a first payment or an upgrade. The server works out the amount, makes the invoice and opens the payment. The plan applies only once the server has confirmed the payment.',
  })
  @ApiResponse({
    status: 200,
    description: 'The invoice and what the browser needs to pay it.',
  })
  @ApiResponse({
    status: 400,
    description: 'Billing details are missing.',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse(forbidden)
  checkout(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: choiceInput }) input: ChoiceInput,
  ): Promise<Checkout> {
    return this.subscriptions.checkout(
      auth,
      input.planCode,
      input.cycle as BillingCycle,
    );
  }

  @Post('pay')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pay an invoice that is waiting, for example a renewal',
  })
  @ApiResponse({
    status: 200,
    description: 'What the browser needs to pay it.',
  })
  @ApiResponse(forbidden)
  pay(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: payInput }) input: { invoiceId: string },
  ): Promise<Checkout> {
    return this.subscriptions.pay(auth, input.invoiceId);
  }

  @Post('change-at-renewal')
  @HttpCode(204)
  @ApiOperation({
    summary:
      'Move to a cheaper plan, or another billing cycle, at the next renewal',
    description:
      'Nothing changes until the paid period ends. Nothing is ever deleted; what is over the new limits stays, and adding more is blocked.',
  })
  @ApiResponse({ status: 204, description: 'Booked.' })
  @ApiResponse(forbidden)
  changeAtRenewal(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: choiceInput }) input: ChoiceInput,
  ): Promise<void> {
    return this.subscriptions.changeAtRenewal(
      auth,
      input.planCode,
      input.cycle as BillingCycle,
    );
  }

  @Delete('change-at-renewal')
  @HttpCode(204)
  @ApiOperation({ summary: 'Drop the change that was waiting for the renewal' })
  @ApiResponse({ status: 204, description: 'The current plan stays.' })
  @ApiResponse(forbidden)
  keepPlan(@CurrentAuth() auth: AuthContext): Promise<void> {
    return this.subscriptions.keepCurrentPlan(auth);
  }

  @Post('cancel')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Cancel the subscription',
    description:
      'A paid period runs to its end and is not renewed. No data is deleted, and the restaurant can subscribe again.',
  })
  @ApiResponse({ status: 204, description: 'Cancelled.' })
  @ApiResponse(forbidden)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: cancelInput }) input: { reason?: string },
  ): Promise<void> {
    return this.subscriptions.cancel(auth, input.reason || null);
  }

  @Post('keep')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Take back a cancellation before the paid period ends',
  })
  @ApiResponse({
    status: 204,
    description: 'The subscription renews as before.',
  })
  @ApiResponse(forbidden)
  keep(@CurrentAuth() auth: AuthContext): Promise<void> {
    return this.subscriptions.keep(auth);
  }

  @Get('invoices')
  @ApiOperation({
    summary: 'Billing history: every invoice with how its payment went',
    description:
      'Newest first. Invoices and payments cannot be changed from here.',
  })
  @ApiResponse({ status: 200, description: 'One page of invoices.' })
  @ApiResponse(forbidden)
  invoices(
    @Query({ schema: invoicesQuery }) query: z.infer<typeof invoicesQuery>,
  ): Promise<Paginated<InvoiceListItem>> {
    return this.subscriptions.invoices(query);
  }

  @Get('invoices/:id/pdf')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'One invoice as a PDF' })
  @ApiResponse({ status: 200, description: 'A PDF file.' })
  @ApiResponse({
    status: 404,
    description: 'Not one of this restaurant’s invoices.',
    standardSchema: apiErrorSchema,
  })
  async invoicePdf(
    @Param('id', { schema: idParam }) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { number, pdf } = await this.subscriptions.invoicePdf(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${number.replace(/[^A-Za-z0-9]/g, '-')}.pdf"`,
    );
    return new StreamableFile(pdf);
  }

  @Post('test-payment')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Test gateway only: play the gateway for a payment you opened',
    description:
      'Exists only where the test gateway is in use. It makes the server send itself the signed message a real gateway would send, for success, failure or a wrong amount.',
  })
  @ApiResponse({
    status: 200,
    description: 'How the server handled the message.',
  })
  @ApiResponse({
    status: 404,
    description: 'Not the test gateway.',
    standardSchema: apiErrorSchema,
  })
  async testPayment(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: simulateInput }) input: z.infer<typeof simulateInput>,
  ): Promise<{ outcome: string }> {
    return {
      outcome: await this.payments.simulate(
        auth.tenantId,
        input.orderId,
        input.outcome,
      ),
    };
  }
}

/** Where the payment gateway tells the server what happened to a payment. */
@ApiTags('Subscription')
@Controller('payments')
export class PaymentWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('webhook')
  @Public()
  @AllowedDuringMaintenance()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Messages from the payment gateway',
    description:
      'Called by the gateway, not by a browser. The signature is checked against the exact bytes received; a message that fails is rejected and logged. The same message twice is handled once.',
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
