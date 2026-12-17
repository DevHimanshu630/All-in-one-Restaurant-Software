import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { API_ERROR_EXAMPLE, apiErrorSchema } from '../common/api-error.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import {
  type CopyChannelInput,
  type CopyMenuInput,
  copyChannelSchema,
  copyMenuSchema,
  menuIdSchema,
  type OutletMenu,
  type OutletMenuQuery,
  type OutletMenuSetup,
  outletMenuQuery,
  outletMenuSchema,
  outletMenuSetupSchema,
  type SetAvailabilityInput,
  type SetSwitchesInput,
  setAvailabilitySchema,
  setSwitchesSchema,
} from './menu.schemas.js';
import { OutletMenuService } from './outlet-menu.service.js';

const INVALID = {
  status: 400,
  description: 'Invalid value. Nothing is saved.',
  standardSchema: apiErrorSchema,
  example: API_ERROR_EXAMPLE,
};

const availabilitySchema = z.object({
  itemId: z.uuid(),
  available: z.boolean(),
  until: z.iso.datetime().nullable(),
});

@ApiTags('Menu: what an outlet sells')
@Controller('outlets/:outletId')
@ApiResponse({
  status: 403,
  description:
    'The person is not assigned to this outlet, or the role may not do this.',
  standardSchema: apiErrorSchema,
})
@ApiResponse({
  status: 404,
  description: 'No such outlet in this restaurant.',
  standardSchema: apiErrorSchema,
})
export class OutletMenuController {
  constructor(private readonly outletMenu: OutletMenuService) {}

  @Get('menu')
  @ApiOperation({
    summary: 'The menu to bill from at an outlet',
    description:
      'Only what this outlet sells on the given order channel, with the price it charges there, the GST of each item, its sizes and its add-on groups. Items that have run out or are not served at this hour are included with `available: false`, so a screen can show them greyed out. An order must be checked against this menu.',
  })
  @ApiResponse({ status: 200, standardSchema: outletMenuSchema })
  menu(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: outletMenuQuery }) query: OutletMenuQuery,
  ): Promise<OutletMenu> {
    return this.outletMenu.outletMenu(auth, outletId, query.channel ?? null);
  }

  @Get('menu-setup')
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: "An outlet's menu switches and prices",
    description:
      'Every current category and item with whether this outlet sells it. With `channel`, the switches and prices of that order channel.',
  })
  @ApiResponse({ status: 200, standardSchema: outletMenuSetupSchema })
  setup(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: outletMenuQuery }) query: OutletMenuQuery,
  ): Promise<OutletMenuSetup> {
    return this.outletMenu.setup(auth, outletId, query.channel ?? null);
  }

  @Put('menu-setup')
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Switch categories and items on or off at an outlet',
    description:
      'Only what is named changes. Without `channel` the switch is for the whole outlet; with it, for that order channel only. Switching a category off hides all its items there. Other outlets are not affected.',
  })
  @ApiResponse({ status: 200, standardSchema: outletMenuSetupSchema })
  @ApiResponse(INVALID)
  setSwitches(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: setSwitchesSchema }) body: SetSwitchesInput,
  ): Promise<OutletMenuSetup> {
    return this.outletMenu.setSwitches(auth, outletId, body);
  }

  @Post('menu-setup/copy')
  @HttpCode(200)
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: "Copy another outlet's menu",
    description:
      'This outlet then sells exactly what the other one sells, on every channel. Prices are not copied. The person must work at both outlets.',
  })
  @ApiResponse({ status: 200, standardSchema: outletMenuSetupSchema })
  @ApiResponse(INVALID)
  copy(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: copyMenuSchema }) body: CopyMenuInput,
  ): Promise<OutletMenuSetup> {
    return this.outletMenu.copyFromOutlet(auth, outletId, body.fromOutletId);
  }

  @Post('menu-setup/copy-channel')
  @HttpCode(200)
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: "Copy one order channel's menu to another",
    description:
      'The target channel gets the same included items and prices as the source. `from: null` clears the target, so it follows the outlet menu again.',
  })
  @ApiResponse({ status: 200, standardSchema: outletMenuSetupSchema })
  @ApiResponse(INVALID)
  copyChannel(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: copyChannelSchema }) body: CopyChannelInput,
  ): Promise<OutletMenuSetup> {
    return this.outletMenu.copyChannel(auth, outletId, body.from, body.to);
  }

  @Put('availability/:itemId')
  @RequirePermission('menu.availability')
  @ApiOperation({
    summary: 'Mark an item as run out, or back in stock, at an outlet',
    description:
      '`until: "end_of_day"` brings the item back by itself when the outlet\'s business day ends. Owner, manager, cashier and kitchen staff may do this, at their own outlets.',
  })
  @ApiResponse({ status: 200, standardSchema: availabilitySchema })
  @ApiResponse(INVALID)
  setAvailability(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Param('itemId', { schema: menuIdSchema }) itemId: string,
    @Body({ schema: setAvailabilitySchema }) body: SetAvailabilityInput,
  ): Promise<z.infer<typeof availabilitySchema>> {
    return this.outletMenu.setAvailability(
      auth,
      outletId,
      itemId,
      body.available,
      body.until === 'end_of_day',
    );
  }
}
