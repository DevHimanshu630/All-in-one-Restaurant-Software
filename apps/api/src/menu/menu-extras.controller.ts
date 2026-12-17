import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { API_ERROR_EXAMPLE, apiErrorSchema } from '../common/api-error.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import { MenuExtrasService } from './menu-extras.service.js';
import {
  ITEM_EXAMPLE,
  type Item,
  type ItemPrices,
  itemPricesSchema,
  itemSchema,
  menuIdSchema,
  type ModifierGroup,
  modifierGroupSchema,
  type SaveModifierGroupInput,
  type SetItemGroupsInput,
  type SetOutletPricesInput,
  type SetVariantsInput,
  saveModifierGroupSchema,
  setItemGroupsSchema,
  setOutletPricesSchema,
  setVariantsSchema,
} from './menu.schemas.js';

const INVALID = {
  status: 400,
  description: 'Invalid value, with one entry per field. Nothing is saved.',
  standardSchema: apiErrorSchema,
  example: API_ERROR_EXAMPLE,
};
const FORBIDDEN = {
  status: 403,
  description:
    'The menu shared by all outlets is changed by an owner, or by a manager who works at every outlet.',
  standardSchema: apiErrorSchema,
};
const MISSING = {
  status: 404,
  description: 'Not in this restaurant.',
  standardSchema: apiErrorSchema,
};

const GROUP_EXAMPLE: ModifierGroup = {
  id: '7c6b5a49-3827-4f16-a5b4-c3d2e1f0a9b8',
  name: 'Extra toppings',
  minSelect: 0,
  maxSelect: 3,
  status: 'active',
  options: [
    {
      id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      name: 'Extra cheese',
      pricePaise: 4000,
      foodType: 'veg',
      status: 'active',
    },
  ],
  usedBy: 4,
};

@ApiTags('Menu: variants and add-ons of an item')
@Controller('menu/items/:id')
@ApiResponse(MISSING)
export class ItemExtrasController {
  constructor(private readonly extras: MenuExtrasService) {}

  @Put('variants')
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: "Set an item's variants",
    description:
      'Send the whole list in order: Half, Full. A variant with an id is changed, one without is added, one left out is removed. An empty list removes them all. One active variant is always the default, and the item price follows it.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: itemSchema,
    example: ITEM_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(FORBIDDEN)
  setVariants(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
    @Body({ schema: setVariantsSchema }) body: SetVariantsInput,
  ): Promise<Item> {
    return this.extras.setVariants(auth, id, body);
  }

  @Put('modifier-groups')
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Set the add-on groups offered with an item',
    description: 'Send the whole list in the order the groups should be asked.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: itemSchema,
    example: ITEM_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(FORBIDDEN)
  setGroups(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
    @Body({ schema: setItemGroupsSchema }) body: SetItemGroupsInput,
  ): Promise<Item> {
    return this.extras.setItemGroups(auth, id, body.groupIds);
  }

  @Get('prices')
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'The price of an item at each outlet',
    description:
      'The menu price, and the prices outlets set for themselves. Only the outlets the caller works at are listed.',
  })
  @ApiResponse({ status: 200, standardSchema: itemPricesSchema })
  getPrices(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
  ): Promise<ItemPrices> {
    return this.extras.getPrices(auth, id);
  }

  @Put('prices/:outletId')
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: "Set an outlet's own price for an item",
    description:
      'Only the prices named are changed; `pricePaise: null` removes the outlet price so the menu price applies again. An owner can do this for any outlet, a manager for the outlets they work at. Applies to new orders only.',
  })
  @ApiResponse({ status: 200, standardSchema: itemPricesSchema })
  @ApiResponse(INVALID)
  @ApiResponse({
    status: 403,
    description: 'The person is not assigned to this outlet.',
    standardSchema: apiErrorSchema,
  })
  setPrices(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: setOutletPricesSchema }) body: SetOutletPricesInput,
  ): Promise<ItemPrices> {
    return this.extras.setOutletPrices(auth, id, outletId, body);
  }
}

@ApiTags('Menu: add-on groups')
@Controller('menu/modifier-groups')
@ApiResponse(FORBIDDEN)
export class ModifierGroupsController {
  constructor(private readonly extras: MenuExtrasService) {}

  @Get()
  @ApiOperation({
    summary: 'The add-on groups, with their options',
    description:
      'A group such as "Extra toppings" can be offered with many items. `minSelect` of 1 or more makes a choice compulsory.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.array(modifierGroupSchema),
    example: [GROUP_EXAMPLE],
  })
  list(): Promise<ModifierGroup[]> {
    return this.extras.listGroups();
  }

  @Post()
  @RequirePermission('menu.manage')
  @ApiOperation({ summary: 'Add an add-on group with its options' })
  @ApiResponse({
    status: 201,
    standardSchema: modifierGroupSchema,
    example: GROUP_EXAMPLE,
  })
  @ApiResponse(INVALID)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: saveModifierGroupSchema }) body: SaveModifierGroupInput,
  ): Promise<ModifierGroup> {
    return this.extras.saveGroup(auth, undefined, body);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One add-on group' })
  @ApiResponse({
    status: 200,
    standardSchema: modifierGroupSchema,
    example: GROUP_EXAMPLE,
  })
  @ApiResponse(MISSING)
  get(
    @Param('id', { schema: menuIdSchema }) id: string,
  ): Promise<ModifierGroup> {
    return this.extras.getGroup(id);
  }

  @Put(':id')
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Replace an add-on group',
    description:
      'Send the whole group with its options in order. An option with an id is changed, one without is added, one left out is removed.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: modifierGroupSchema,
    example: GROUP_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(MISSING)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
    @Body({ schema: saveModifierGroupSchema }) body: SaveModifierGroupInput,
  ): Promise<ModifierGroup> {
    return this.extras.saveGroup(auth, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Delete an add-on group',
    description: 'Only a group no item uses. Otherwise switch it off.',
  })
  @ApiResponse({ status: 204 })
  @ApiResponse(MISSING)
  @ApiResponse({
    status: 409,
    description: 'Items still offer this group.',
    standardSchema: apiErrorSchema,
  })
  remove(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
  ): Promise<void> {
    return this.extras.deleteGroup(auth, id);
  }
}
