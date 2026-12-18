import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { API_ERROR_EXAMPLE, apiErrorSchema } from '../common/api-error.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import {
  type CreatePrinterInput,
  createPrinterSchema,
  type Printer,
  printerIdSchema,
  printerSchema,
  type UpdatePrinterInput,
  updatePrinterSchema,
} from './printers.schemas.js';
import { PrintersService } from './printers.service.js';

const INVALID = {
  status: 400,
  description: 'Invalid value, with one entry per field. Nothing is saved.',
  standardSchema: apiErrorSchema,
  example: API_ERROR_EXAMPLE,
};
const FORBIDDEN = {
  status: 403,
  description:
    'Only an owner or a manager of this outlet can change its printers.',
  standardSchema: apiErrorSchema,
};

@ApiTags('Billing: printers')
@Controller('outlets/:outletId/printers')
@ApiResponse(FORBIDDEN)
@ApiResponse({
  status: 404,
  description: 'No such outlet in this restaurant.',
  standardSchema: apiErrorSchema,
})
export class OutletPrintersController {
  constructor(private readonly printers: PrintersService) {}

  @Get()
  @RequirePermission('billing.use')
  @ApiOperation({
    summary: 'The printers of an outlet',
    description:
      'Printing goes through the browser: the device is picked in its print window. A printer here says what it is for (receipts or kitchen tickets) and how wide its paper is (58 mm, 80 mm or A4), which decides the layout that is printed.',
  })
  @ApiResponse({ status: 200, standardSchema: z.array(printerSchema) })
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<Printer[]> {
    return this.printers.list(auth, outletId);
  }

  @Post()
  @RequirePermission('restaurant.manage')
  @ApiOperation({
    summary: 'Add a printer',
    description:
      'The first printer for a purpose becomes its default. A name is used once per outlet.',
  })
  @ApiResponse({ status: 201, standardSchema: printerSchema })
  @ApiResponse(INVALID)
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: createPrinterSchema }) body: CreatePrinterInput,
  ): Promise<Printer> {
    return this.printers.create(auth, outletId, body);
  }
}

@ApiTags('Billing: printers')
@Controller('printers/:id')
@ApiResponse(FORBIDDEN)
export class PrintersController {
  constructor(private readonly printers: PrintersService) {}

  @Patch()
  @RequirePermission('restaurant.manage')
  @ApiOperation({
    summary: 'Change a printer, switch it off or on, or make it the default',
    description:
      '`status: "inactive"` switches a printer off: it is no longer used, and if it was the default the oldest working printer for that purpose takes over. One printer per purpose is the default.',
  })
  @ApiResponse({ status: 200, standardSchema: printerSchema })
  @ApiResponse(INVALID)
  @ApiResponse({
    status: 404,
    description: 'Not in this restaurant.',
    standardSchema: apiErrorSchema,
  })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: printerIdSchema }) id: string,
    @Body({ schema: updatePrinterSchema }) body: UpdatePrinterInput,
  ): Promise<Printer> {
    return this.printers.update(auth, id, body);
  }
}
