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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import {
  API_ERROR_EXAMPLE,
  ApiException,
  apiErrorSchema,
} from '../common/api-error.js';
import type { Paginated } from '../common/pagination.js';
import {
  CATEGORY_EXAMPLE,
  type Category,
  type CreateCategoryInput,
  type CreateItemInput,
  type CreateTaxRateInput,
  categorySchema,
  createCategorySchema,
  createItemSchema,
  createTaxRateSchema,
  ITEM_EXAMPLE,
  type Item,
  itemListSchema,
  itemSchema,
  type ListCategoriesQuery,
  type ListItemsQuery,
  listCategoriesQuery,
  listItemsQuery,
  menuIdSchema,
  type ReorderInput,
  reorderSchema,
  TAX_RATE_EXAMPLE,
  type TaxRate,
  taxRateSchema,
  type UpdateCategoryInput,
  type UpdateItemInput,
  type UpdateTaxRateInput,
  updateCategorySchema,
  updateItemSchema,
  updateTaxRateSchema,
} from './menu.schemas.js';
import { MAX_IMAGE_BYTES } from './item-image.js';
import { MenuService } from './menu.service.js';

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
const TAKEN = {
  status: 409,
  description: 'The name or code is already used.',
  standardSchema: apiErrorSchema,
};

@ApiTags('Menu: GST rates')
@Controller('menu/tax-rates')
export class TaxRatesController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  @ApiOperation({
    summary: 'The GST rates of this restaurant',
    description:
      'Rates are in hundredths of a percent (5% is 500). A bill shows a rate as CGST and SGST in equal halves.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.array(taxRateSchema),
    example: [TAX_RATE_EXAMPLE],
  })
  list(): Promise<TaxRate[]> {
    return this.menu.listTaxRates();
  }

  @Post()
  @RequirePermission('business.manage')
  @ApiOperation({ summary: 'Add a GST rate', description: 'Owners only.' })
  @ApiResponse({
    status: 201,
    standardSchema: taxRateSchema,
    example: TAX_RATE_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(TAKEN)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createTaxRateSchema }) body: CreateTaxRateInput,
  ): Promise<TaxRate> {
    return this.menu.createTaxRate(auth, body);
  }

  @Patch(':id')
  @RequirePermission('business.manage')
  @ApiOperation({
    summary: 'Change a GST rate',
    description:
      'Owners only. Applies to new bills; bills already issued keep their tax. A rate is never deleted, only switched off, and the default cannot be switched off.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: taxRateSchema,
    example: TAX_RATE_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(MISSING)
  @ApiResponse(TAKEN)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
    @Body({ schema: updateTaxRateSchema }) body: UpdateTaxRateInput,
  ): Promise<TaxRate> {
    return this.menu.updateTaxRate(auth, id, body);
  }
}

@ApiTags('Menu: categories')
@Controller('menu/categories')
@ApiResponse(FORBIDDEN)
export class CategoriesController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  @ApiOperation({
    summary: 'The menu categories, in menu order',
    description: '`archived=true` lists the archived ones instead.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.array(categorySchema),
    example: [CATEGORY_EXAMPLE],
  })
  list(
    @Query({ schema: listCategoriesQuery }) query: ListCategoriesQuery,
  ): Promise<Category[]> {
    return this.menu.listCategories(query.archived);
  }

  @Post()
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Add a category',
    description: 'It goes to the end of the menu.',
  })
  @ApiResponse({
    status: 201,
    standardSchema: categorySchema,
    example: CATEGORY_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(TAKEN)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createCategorySchema }) body: CreateCategoryInput,
  ): Promise<Category> {
    return this.menu.createCategory(auth, body);
  }

  @Post('reorder')
  @HttpCode(200)
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Save the order of the categories',
    description: 'Send every current category id once, first to last.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.array(categorySchema),
    example: [CATEGORY_EXAMPLE],
  })
  @ApiResponse(INVALID)
  reorder(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: reorderSchema }) body: ReorderInput,
  ): Promise<Category[]> {
    return this.menu.reorderCategories(auth, body.ids);
  }

  @Patch(':id')
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Change a category',
    description: 'Send only the fields to change.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: categorySchema,
    example: CATEGORY_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(MISSING)
  @ApiResponse(TAKEN)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
    @Body({ schema: updateCategorySchema }) body: UpdateCategoryInput,
  ): Promise<Category> {
    return this.menu.updateCategory(auth, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Archive a category',
    description:
      'Hides it and its items from billing and the menu. Nothing is deleted, and old orders keep its name.',
  })
  @ApiResponse({ status: 200, standardSchema: categorySchema })
  @ApiResponse(MISSING)
  archive(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
  ): Promise<Category> {
    return this.menu.archiveCategory(auth, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Restore an archived category',
    description: 'It returns at the end of the menu, with its items.',
  })
  @ApiResponse({ status: 200, standardSchema: categorySchema })
  @ApiResponse(MISSING)
  restore(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
  ): Promise<Category> {
    return this.menu.restoreCategory(auth, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Delete a category for good',
    description: 'Only a category that has no items. Otherwise archive it.',
  })
  @ApiResponse({ status: 204 })
  @ApiResponse(MISSING)
  @ApiResponse({
    status: 409,
    description: 'The category has items.',
    standardSchema: apiErrorSchema,
  })
  remove(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
  ): Promise<void> {
    return this.menu.deleteCategory(auth, id);
  }
}

@ApiTags('Menu: items')
@Controller('menu/items')
@ApiResponse(FORBIDDEN)
export class ItemsController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  @ApiOperation({
    summary: 'The menu items',
    description:
      'Search by name or short code; filter by category, food type and status. Prices are in paise. `archived=true` lists the archived ones instead.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: itemListSchema,
    example: {
      data: [ITEM_EXAMPLE],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    },
  })
  list(
    @Query({ schema: listItemsQuery }) query: ListItemsQuery,
  ): Promise<Paginated<Item>> {
    return this.menu.listItems(query);
  }

  @Post()
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Add an item',
    description: 'The price is in paise: ₹249 is 24900.',
  })
  @ApiResponse({
    status: 201,
    standardSchema: itemSchema,
    example: ITEM_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(TAKEN)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createItemSchema }) body: CreateItemInput,
  ): Promise<Item> {
    return this.menu.createItem(auth, body);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One item' })
  @ApiResponse({
    status: 200,
    standardSchema: itemSchema,
    example: ITEM_EXAMPLE,
  })
  @ApiResponse(MISSING)
  get(@Param('id', { schema: menuIdSchema }) id: string): Promise<Item> {
    return this.menu.getItem(id);
  }

  @Patch(':id')
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Change an item',
    description:
      'Send only the fields to change. Orders and bills already made keep the name and price they had.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: itemSchema,
    example: ITEM_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(MISSING)
  @ApiResponse(TAKEN)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
    @Body({ schema: updateItemSchema }) body: UpdateItemInput,
  ): Promise<Item> {
    return this.menu.updateItem(auth, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: 'Archive an item',
    description:
      'It can no longer be ordered, but stays in old orders and reports.',
  })
  @ApiResponse({ status: 200, standardSchema: itemSchema })
  @ApiResponse(MISSING)
  archive(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
  ): Promise<Item> {
    return this.menu.archiveItem(auth, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('menu.manage')
  @ApiOperation({ summary: 'Restore an archived item' })
  @ApiResponse({ status: 200, standardSchema: itemSchema })
  @ApiResponse(MISSING)
  restore(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
  ): Promise<Item> {
    return this.menu.restoreItem(auth, id);
  }

  @Put(':id/image')
  @RequirePermission('menu.manage')
  // Up to twice the allowed size is read, so a photo that is a little too big
  // is refused in words; anything beyond that is cut off early with a 413.
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: MAX_IMAGE_BYTES * 2, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['image'],
      properties: { image: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({
    summary: "Set or replace an item's photo",
    description:
      'Send the file as form field `image`: a JPG, PNG or WebP photo of at most 5 MB and at least 200 pixels wide and tall. The file is checked by reading it, not by its name. Two sizes are kept: up to 1200 px, and a 320 px square.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: itemSchema,
    example: ITEM_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(MISSING)
  setImage(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
    @UploadedFile() file?: { buffer: Buffer },
  ): Promise<Item> {
    if (!file) {
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Request validation failed',
        [{ field: 'image', message: 'Choose a photo to upload.' }],
      );
    }
    return this.menu.setItemImage(auth, id, file.buffer);
  }

  @Delete(':id/image')
  @HttpCode(200)
  @RequirePermission('menu.manage')
  @ApiOperation({
    summary: "Remove an item's photo",
    description: 'The item then shows the placeholder.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: itemSchema,
    example: ITEM_EXAMPLE,
  })
  @ApiResponse(MISSING)
  removeImage(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: menuIdSchema }) id: string,
  ): Promise<Item> {
    return this.menu.removeItemImage(auth, id);
  }
}
