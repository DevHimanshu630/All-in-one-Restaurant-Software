import {
  Body,
  Controller,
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
import { apiErrorSchema } from '../common/api-error.js';
import type { Paginated } from '../common/pagination.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import {
  type Board,
  type BoardQuery,
  boardQuery,
  boardSchema,
  type CreateStationInput,
  createStationSchema,
  type KitchenHistoryQuery,
  type KitchenTicket,
  kitchenHistoryQuery,
  kitchenTicketSchema,
  kotIdSchema,
  type Performance,
  type PerformanceQuery,
  performanceQuery,
  performanceSchema,
  printResultSchema,
  type Routes,
  routesSchema,
  type SeenInput,
  type SetRoutesInput,
  seenSchema,
  setRoutesSchema,
  type Station,
  stationIdSchema,
  stationSchema,
  type TicketActionInput,
  ticketActionSchema,
  type UpdateStationInput,
  updateStationSchema,
} from './kitchen.schemas.js';
import { KitchenService } from './kitchen.service.js';
import { StationsService } from './stations.service.js';
import { RequireFeature } from '../subscriptions/subscription.decorators.js';

const FORBIDDEN = {
  status: 403,
  description:
    'The role does not have the permission, or the person is not assigned to this outlet.',
  standardSchema: apiErrorSchema,
};
const MISSING = {
  status: 404,
  description: 'Not found in this restaurant.',
  standardSchema: apiErrorSchema,
};
const WRONG_STEP = {
  status: 409,
  description:
    '`KOT_STATUS`: no item of the ticket can take this step (for example it is already ready, or someone else just did it). `KOT_CANCELLED`: the ticket was cancelled.',
  standardSchema: apiErrorSchema,
};

@ApiTags('Kitchen')
@Controller('outlets/:outletId/kitchen')
@RequireFeature('kitchen_display')
@RequirePermission('kitchen.use')
export class OutletKitchenController {
  constructor(
    private readonly kitchen: KitchenService,
    private readonly stations: StationsService,
  ) {}

  @Get('board')
  @ApiOperation({
    summary: 'The kitchen screen',
    description:
      "Tickets with something still to cook (urgent first, then oldest first), tickets that are ready and not yet served, and cancellations nobody has confirmed. With `stationId`, only that station's items are included and a ticket leaves the list when that station has finished its part. `serverTime` lets the screen run its timers from the server's clock.",
  })
  @ApiResponse({ status: 200, standardSchema: boardSchema })
  @ApiResponse(FORBIDDEN)
  board(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: boardQuery }) query: BoardQuery,
  ): Promise<Board> {
    return this.kitchen.board(auth, outletId, query.stationId);
  }

  @Get('ready')
  @RequirePermission('orders.manage', 'billing.use')
  @ApiOperation({
    summary: 'Food waiting to be served',
    description:
      'Tickets with at least one item that is ready and not yet served or handed over, longest waiting first. For waiters and cashiers.',
  })
  @ApiResponse({ status: 200, standardSchema: z.array(kitchenTicketSchema) })
  @ApiResponse(FORBIDDEN)
  waiting(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<KitchenTicket[]> {
    return this.kitchen.waiting(auth, outletId);
  }

  @Get('history')
  @ApiOperation({
    summary: 'Kitchen history',
    description:
      'Tickets that are ready, served or cancelled, and tickets with a cancelled item, newest first. Filter by business date, station and status; `q` finds a ticket number or an order number. Read-only.',
  })
  @ApiResponse(FORBIDDEN)
  history(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: kitchenHistoryQuery }) query: KitchenHistoryQuery,
  ): Promise<Paginated<KitchenTicket>> {
    return this.kitchen.history(auth, outletId, query);
  }

  @Get('performance')
  @RequirePermission('reports.view')
  @ApiOperation({
    summary: 'How long the kitchen takes',
    description:
      'Average waiting time (sent until cooking started), preparation time (cooking started until ready) and total time, for a range of business dates (the last 7 days by default, at most 92), by day, by hour and by station, with the tickets that took longer than their target. Cancelled tickets and items are not counted.',
  })
  @ApiResponse({ status: 200, standardSchema: performanceSchema })
  @ApiResponse(FORBIDDEN)
  performance(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: performanceQuery }) query: PerformanceQuery,
  ): Promise<Performance> {
    return this.kitchen.performance(auth, outletId, query);
  }

  @Get('stations')
  @RequirePermission('kitchen.use', 'restaurant.manage')
  @ApiOperation({
    summary: 'List the kitchen stations of an outlet',
    description:
      'The default station first. Every outlet has one default station ("Main kitchen" until renamed), made the first time it is needed.',
  })
  @ApiResponse({ status: 200, standardSchema: z.array(stationSchema) })
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<Station[]> {
    return this.stations.list(auth, outletId);
  }

  @Post('stations')
  @RequirePermission('restaurant.manage')
  @ApiOperation({ summary: 'Add a kitchen station' })
  @ApiResponse({ status: 201, standardSchema: stationSchema })
  @ApiResponse({
    status: 409,
    description:
      '`STATION_NAME_TAKEN`: the outlet has a station with this name.',
    standardSchema: apiErrorSchema,
  })
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: createStationSchema }) body: CreateStationInput,
  ): Promise<Station> {
    return this.stations.create(auth, outletId, body);
  }

  @Get('routes')
  @RequirePermission('restaurant.manage')
  @ApiOperation({
    summary: 'Which station cooks what',
    description:
      'The menu with the station of each category, and of each item that goes somewhere else than its category. `null` means: follow the category, or the default station.',
  })
  @ApiResponse({ status: 200, standardSchema: routesSchema })
  routes(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<Routes> {
    return this.stations.routes(auth, outletId);
  }

  @Put('routes')
  @RequirePermission('restaurant.manage')
  @ApiOperation({
    summary: 'Set which station cooks what',
    description:
      'Send only the categories and items to change. An item goes to one station. Tickets already in the kitchen stay where they are; only tickets sent from now on follow the new rules.',
  })
  @ApiResponse({ status: 200, standardSchema: routesSchema })
  setRoutes(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: setRoutesSchema }) body: SetRoutesInput,
  ): Promise<Routes> {
    return this.stations.setRoutes(auth, outletId, body);
  }
}

@ApiTags('Kitchen')
@Controller('kitchen')
@RequireFeature('kitchen_display')
@RequirePermission('kitchen.use')
export class KitchenController {
  constructor(
    private readonly kitchen: KitchenService,
    private readonly stations: StationsService,
  ) {}

  @Patch('stations/:id')
  @RequirePermission('restaurant.manage')
  @ApiOperation({
    summary: 'Change a kitchen station',
    description:
      'Rename it, set its own target time, turn it off or on, or make it the default. The default station cannot be turned off, and neither can a station that still has tickets to cook.',
  })
  @ApiResponse({ status: 200, standardSchema: stationSchema })
  @ApiResponse({
    status: 409,
    description:
      '`STATION_NAME_TAKEN`, `STATION_IS_DEFAULT` or `STATION_BUSY`.',
    standardSchema: apiErrorSchema,
  })
  updateStation(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: stationIdSchema }) id: string,
    @Body({ schema: updateStationSchema }) body: UpdateStationInput,
  ): Promise<Station> {
    return this.stations.update(auth, id, body);
  }

  @Get('tickets/:id')
  @RequirePermission('kitchen.use', 'orders.manage', 'billing.use')
  @ApiOperation({
    summary: 'Get one kitchen ticket',
    description:
      'Its items with their station and status, and the time and person of each step.',
  })
  @ApiResponse({ status: 200, standardSchema: kitchenTicketSchema })
  @ApiResponse(MISSING)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: kotIdSchema }) id: string,
  ): Promise<KitchenTicket> {
    return this.kitchen.get(auth, id);
  }

  @Post('tickets/:id/accept')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Accept a ticket',
    description:
      'The kitchen has seen it. Only items that are new can be accepted; when two people accept at the same moment, the second gets `KOT_STATUS`.',
  })
  @ApiResponse({ status: 200, standardSchema: kitchenTicketSchema })
  @ApiResponse(WRONG_STEP)
  accept(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: kotIdSchema }) id: string,
    @Body({ schema: ticketActionSchema }) body: TicketActionInput,
  ): Promise<KitchenTicket> {
    return this.kitchen.step(auth, id, 'accepted', body);
  }

  @Post('tickets/:id/start')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Start preparing',
    description: 'Cooking has started. The order becomes "preparing".',
  })
  @ApiResponse({ status: 200, standardSchema: kitchenTicketSchema })
  @ApiResponse(WRONG_STEP)
  start(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: kotIdSchema }) id: string,
    @Body({ schema: ticketActionSchema }) body: TicketActionInput,
  ): Promise<KitchenTicket> {
    return this.kitchen.step(auth, id, 'preparing', body);
  }

  @Post('tickets/:id/ready')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark food ready',
    description:
      "The whole ticket, one station's part (`stationId`) or single items (`itemIds`). A ticket is ready when all its items are; an order is ready when nothing of it is still on its way. Waiters and cashiers are told at once.",
  })
  @ApiResponse({ status: 200, standardSchema: kitchenTicketSchema })
  @ApiResponse(WRONG_STEP)
  ready(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: kotIdSchema }) id: string,
    @Body({ schema: ticketActionSchema }) body: TicketActionInput,
  ): Promise<KitchenTicket> {
    return this.kitchen.step(auth, id, 'ready', body);
  }

  @Post('tickets/:id/reopen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take back "ready"',
    description:
      'For food marked ready by mistake: it goes back to preparing. Not possible once it has been served.',
  })
  @ApiResponse({ status: 200, standardSchema: kitchenTicketSchema })
  @ApiResponse(WRONG_STEP)
  reopen(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: kotIdSchema }) id: string,
    @Body({ schema: ticketActionSchema }) body: TicketActionInput,
  ): Promise<KitchenTicket> {
    return this.kitchen.step(auth, id, 'reopen', body);
  }

  @Post('tickets/:id/serve')
  @HttpCode(200)
  @RequirePermission('orders.manage')
  @ApiOperation({
    summary: 'Mark food served or handed over',
    description:
      'For waiters, cashiers and managers. Only food that is ready can be served. The order becomes "served" when everything on it that was not cancelled has been served.',
  })
  @ApiResponse({ status: 200, standardSchema: kitchenTicketSchema })
  @ApiResponse(WRONG_STEP)
  serve(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: kotIdSchema }) id: string,
    @Body({ schema: ticketActionSchema }) body: TicketActionInput,
  ): Promise<KitchenTicket> {
    return this.kitchen.step(auth, id, 'served', body);
  }

  @Post('tickets/:id/seen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirm a cancellation was seen',
    description:
      'For a cancellation ticket. `wasted: true` records that the food had already been made; it is written to the activity log.',
  })
  @ApiResponse({ status: 200, standardSchema: kitchenTicketSchema })
  seen(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: kotIdSchema }) id: string,
    @Body({ schema: seenSchema }) body: SeenInput,
  ): Promise<KitchenTicket> {
    return this.kitchen.seen(auth, id, body);
  }

  @Post('tickets/:id/prints')
  @HttpCode(200)
  @RequirePermission('kitchen.use', 'orders.manage', 'billing.use')
  @ApiOperation({
    summary: 'Record that a ticket was printed',
    description:
      'Call it when the paper ticket is printed. `duplicate` is true for every copy after the first, and the copy must say so.',
  })
  @ApiResponse({ status: 200, standardSchema: printResultSchema })
  print(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: kotIdSchema }) id: string,
  ): Promise<{ duplicate: boolean; printCount: number }> {
    return this.kitchen.recordPrint(auth, id);
  }
}
