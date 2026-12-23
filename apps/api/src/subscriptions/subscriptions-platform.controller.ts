import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { apiErrorSchema } from '../common/api-error.js';
import type { BillingCycle } from '../database/types.js';
import {
  CurrentPlatformUser,
  PlatformArea,
  RequirePlatformPermission,
} from '../platform/platform.decorators.js';
import type { PlatformAuth } from '../platform/platform.types.js';
import { type EntitlementKey, FEATURES, LIMITS } from './entitlements.js';
import { EntitlementsService } from './entitlements.service.js';
import { type Plan, type PlanInput, PlansService } from './plans.service.js';
import {
  type RestaurantSubscription,
  type RevenueReport,
  SubscriptionAdminService,
  type SubscriptionStats,
} from './subscription-admin.service.js';
import {
  contentsInput,
  extendInput,
  manualActivationInput,
  planInput,
  planStatusInput,
  priceInput,
  rangeQuery,
  recordPaymentInput,
  statsListQuery,
  upcomingQuery,
} from './subscriptions.schemas.js';

const idParam = z.uuid({ error: 'Invalid id.' });
const forbidden = {
  status: 403,
  description: 'Not a platform user, or the platform role does not allow it.',
  standardSchema: apiErrorSchema,
};

@ApiTags('Platform: plans')
@PlatformArea()
@Controller('platform/plans')
export class PlatformPlansController {
  constructor(
    private readonly plans: PlansService,
    private readonly entitlements: EntitlementsService,
  ) {}

  @Get()
  @RequirePlatformPermission('plans.view', 'plans.manage')
  @ApiOperation({
    summary:
      'Every plan, with prices, contents and how many restaurants are on it',
  })
  @ApiResponse({
    status: 200,
    description: 'The plans and the names of what a plan can include.',
  })
  @ApiResponse(forbidden)
  async list(): Promise<{
    data: Plan[];
    features: typeof FEATURES;
    limits: typeof LIMITS;
  }> {
    return {
      data: await this.plans.list(),
      features: FEATURES,
      limits: LIMITS,
    };
  }

  @Post()
  @RequirePlatformPermission('plans.manage')
  @ApiOperation({
    summary: 'Create a plan',
    description:
      'It starts as a draft. Set its prices and what it includes, then make it active.',
  })
  @ApiResponse({ status: 201, description: 'The new plan.' })
  @ApiResponse({
    status: 409,
    description: 'The code is taken.',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse(forbidden)
  create(
    @CurrentPlatformUser() user: PlatformAuth,
    @Body({ schema: planInput }) input: PlanInput,
  ): Promise<Plan> {
    return this.plans.create(user, input);
  }

  @Patch(':id')
  @RequirePlatformPermission('plans.manage')
  @ApiOperation({
    summary: 'Change a plan’s name, description or order',
    description: 'The code never changes.',
  })
  @ApiResponse({ status: 200, description: 'The plan.' })
  @ApiResponse(forbidden)
  update(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: planInput }) input: PlanInput,
  ): Promise<Plan> {
    return this.plans.update(user, id, input);
  }

  @Put(':id/status')
  @RequirePlatformPermission('plans.manage')
  @ApiOperation({
    summary: 'Make a plan active, or archive it',
    description:
      'A plan can be made active only when every feature and limit has a value and it has a price. Archiving hides it from new choices; restaurants already on it carry on.',
  })
  @ApiResponse({ status: 200, description: 'The plan.' })
  @ApiResponse({
    status: 409,
    description: 'The plan is not complete.',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse(forbidden)
  setStatus(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: planStatusInput }) input: { status: 'active' | 'archived' },
  ): Promise<Plan> {
    return this.plans.setStatus(user, id, input.status);
  }

  @Delete(':id')
  @RequirePlatformPermission('plans.manage')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a plan nobody has ever used',
    description:
      'A plan with subscribers, or one that was ever invoiced, cannot be deleted: archive it.',
  })
  @ApiResponse({ status: 204, description: 'Deleted.' })
  @ApiResponse({
    status: 409,
    description: 'The plan is in use.',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse(forbidden)
  remove(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
  ): Promise<void> {
    return this.plans.remove(user, id);
  }

  @Put(':id/price')
  @RequirePlatformPermission('plans.manage')
  @ApiOperation({
    summary: 'Set a plan’s price for a billing cycle, from now on',
    description:
      'In paise, before GST unless the setting says prices include it. The old price is kept in the history; invoices already made and restaurants already subscribed keep theirs.',
  })
  @ApiResponse({ status: 200, description: 'The plan.' })
  @ApiResponse(forbidden)
  setPrice(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: priceInput })
    input: { cycle: BillingCycle; amountPaise: number },
  ): Promise<Plan> {
    return this.plans.setPrice(user, id, input.cycle, input.amountPaise);
  }

  @Get(':id/prices')
  @RequirePlatformPermission('plans.view', 'plans.manage')
  @ApiOperation({ summary: 'Every price a plan has had, newest first' })
  @ApiResponse({ status: 200, description: 'The price history.' })
  @ApiResponse(forbidden)
  async prices(@Param('id', { schema: idParam }) id: string) {
    return { data: await this.plans.priceHistory(id) };
  }

  @Put(':id/contents')
  @RequirePlatformPermission('plans.manage')
  @ApiOperation({
    summary: 'Set what a plan includes',
    description:
      'true or false for a feature; a whole number or null (no limit) for a limit. An unknown key is refused. Restaurants on the plan get the change at once.',
  })
  @ApiResponse({ status: 200, description: 'The plan.' })
  @ApiResponse({ status: 400, standardSchema: apiErrorSchema })
  @ApiResponse(forbidden)
  async setContents(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: contentsInput })
    input: Record<string, boolean | number | null>,
  ): Promise<Plan> {
    const { plan, tenantIds } = await this.plans.setEntitlements(
      user,
      id,
      input as Partial<Record<EntitlementKey, boolean | number | null>>,
    );
    await this.entitlements.forget(tenantIds);
    return plan;
  }
}

@ApiTags('Platform: subscriptions')
@PlatformArea()
@Controller('platform')
export class PlatformSubscriptionsController {
  constructor(private readonly admin: SubscriptionAdminService) {}

  @Get('restaurants/:id/subscription')
  @RequirePlatformPermission('restaurants.view')
  @ApiOperation({
    summary: 'A restaurant’s subscription, invoices and subscription history',
  })
  @ApiResponse({
    status: 200,
    description: 'The subscription, or null when it has none.',
  })
  @ApiResponse(forbidden)
  async forRestaurant(
    @Param('id', { schema: idParam }) id: string,
  ): Promise<{ data: RestaurantSubscription | null }> {
    return { data: await this.admin.forRestaurant(id) };
  }

  @Post('restaurants/:id/subscription/activate')
  @RequirePlatformPermission('subscriptions.manage')
  @HttpCode(204)
  @ApiOperation({
    summary:
      'Activate a subscription for a payment received outside the gateway',
    description:
      'Makes the invoice, records the payment and gives the plan. A reason is required.',
  })
  @ApiResponse({ status: 204, description: 'Active.' })
  @ApiResponse(forbidden)
  activate(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: manualActivationInput })
    input: z.infer<typeof manualActivationInput>,
  ): Promise<void> {
    return this.admin.activateManually(user, id, {
      ...input,
      reference: input.reference || null,
    });
  }

  @Post('restaurants/:id/subscription/record-payment')
  @RequirePlatformPermission('subscriptions.manage')
  @HttpCode(204)
  @ApiOperation({
    summary:
      'Settle an invoice that is waiting, for a payment received outside the gateway',
  })
  @ApiResponse({ status: 204, description: 'Paid.' })
  @ApiResponse(forbidden)
  recordPayment(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: recordPaymentInput })
    input: z.infer<typeof recordPaymentInput>,
  ): Promise<void> {
    return this.admin.recordPayment(user, id, {
      ...input,
      reference: input.reference || null,
    });
  }

  @Post('restaurants/:id/subscription/extend-trial')
  @RequirePlatformPermission('subscriptions.manage')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Give a restaurant more trial days',
    description: 'A reason is required.',
  })
  @ApiResponse({ status: 200, description: 'The new end of the trial.' })
  @ApiResponse(forbidden)
  async extendTrial(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: extendInput }) input: { days: number; reason: string },
  ): Promise<{ until: string }> {
    return {
      until: await this.admin.extendTrial(user, id, input.days, input.reason),
    };
  }

  @Post('restaurants/:id/subscription/extend-grace')
  @RequirePlatformPermission('subscriptions.manage')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Give a restaurant more time to pay a renewal',
    description: 'A reason is required.',
  })
  @ApiResponse({ status: 200, description: 'The new end of the grace period.' })
  @ApiResponse(forbidden)
  async extendGrace(
    @CurrentPlatformUser() user: PlatformAuth,
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: extendInput }) input: { days: number; reason: string },
  ): Promise<{ until: string }> {
    return {
      until: await this.admin.extendGrace(user, id, input.days, input.reason),
    };
  }

  @Get('subscriptions/renewals')
  @RequirePlatformPermission(
    'reports.view',
    'subscriptions.manage',
    'restaurants.view',
  )
  @ApiOperation({
    summary: 'Renewals coming up, and renewals that are not paid',
  })
  @ApiResponse({ status: 200, description: 'Two lists.' })
  @ApiResponse(forbidden)
  async renewals(@Query({ schema: upcomingQuery }) query: { days: number }) {
    const [upcoming, failed] = await Promise.all([
      this.admin.upcomingRenewals(query.days),
      this.admin.failedRenewals(),
    ]);
    return { upcoming, failed };
  }

  @Get('subscriptions/stats')
  @RequirePlatformPermission('reports.view')
  @ApiOperation({
    summary: 'Subscription numbers',
    description:
      'Where every restaurant stands today, and what happened between two dates (India time).',
  })
  @ApiResponse({ status: 200, description: 'The numbers.' })
  @ApiResponse(forbidden)
  stats(
    @Query({ schema: rangeQuery }) query: { from: string; to: string },
  ): Promise<SubscriptionStats> {
    return this.admin.stats(query.from, query.to);
  }

  @Get('subscriptions/stats/list')
  @RequirePlatformPermission('reports.view')
  @ApiOperation({ summary: 'The restaurants behind one of the numbers' })
  @ApiResponse({ status: 200, description: 'Up to 200 restaurants.' })
  @ApiResponse(forbidden)
  async statsList(
    @Query({ schema: statsListQuery }) query: z.infer<typeof statsListQuery>,
  ) {
    return {
      data: await this.admin.statsList(query.kind, query.from, query.to),
    };
  }

  @Get('revenue')
  @RequirePlatformPermission('reports.view')
  @ApiOperation({
    summary: 'Money earned from subscriptions',
    description:
      'Paid invoices by their invoice date, with taxable amount and CGST, SGST and IGST apart. Never anything a restaurant itself sold.',
  })
  @ApiResponse({
    status: 200,
    description: 'Totals, splits and the lists that need attention.',
  })
  @ApiResponse(forbidden)
  revenue(
    @Query({ schema: rangeQuery }) query: { from: string; to: string },
  ): Promise<RevenueReport> {
    return this.admin.revenue(query.from, query.to);
  }

  @Get('revenue/export')
  @RequirePlatformPermission('reports.view')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header(
    'Content-Disposition',
    'attachment; filename="rms-subscription-revenue.csv"',
  )
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Every paid invoice of the period as CSV',
    description: 'The export is written to the audit log.',
  })
  @ApiResponse({ status: 200, description: 'A CSV file.' })
  @ApiResponse(forbidden)
  revenueCsv(
    @CurrentPlatformUser() user: PlatformAuth,
    @Query({ schema: rangeQuery }) query: { from: string; to: string },
  ): Promise<string> {
    return this.admin.revenueCsv(user, query.from, query.to);
  }
}
