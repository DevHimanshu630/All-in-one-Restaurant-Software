import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { API_ERROR_EXAMPLE, apiErrorSchema } from '../common/api-error.js';
import type { Paginated } from '../common/pagination.js';
import {
  type CreateOutletInput,
  createOutletSchema,
  type DeactivateOutletInput,
  deactivateOutletSchema,
  type ListOutletsQuery,
  listOutletsQuery,
  OUTLET_EXAMPLE,
  type Outlet,
  outletIdSchema,
  outletListSchema,
  outletSchema,
  type UpdateOutletInput,
  updateOutletSchema,
} from './outlets.schemas.js';
import { OutletAccessService } from './outlet-access.service.js';
import { OutletsService } from './outlets.service.js';

@ApiTags('Outlets')
@Controller('outlets')
@RequirePermission('restaurant.manage')
@ApiResponse({
  status: 403,
  description:
    'The role may not manage outlets. Adding, deactivating and reactivating an outlet, and changing its code or GST details, are for owners.',
  standardSchema: apiErrorSchema,
})
export class OutletsController {
  constructor(
    private readonly outlets: OutletsService,
    private readonly access: OutletAccessService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'List the outlets of this restaurant',
    description:
      'Active and inactive. Search by name or code; filter by status and city.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: outletListSchema,
    example: {
      data: [OUTLET_EXAMPLE],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    },
  })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: listOutletsQuery }) query: ListOutletsQuery,
  ): Promise<Paginated<Outlet>> {
    return this.outlets.list(auth, query);
  }

  @Post()
  @RequirePermission('business.manage')
  @ApiOperation({
    summary: 'Add an outlet',
    description: 'The name and the code must be unique inside the restaurant.',
  })
  @ApiResponse({
    status: 201,
    standardSchema: outletSchema,
    example: OUTLET_EXAMPLE,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid value, with one entry per field.',
    standardSchema: apiErrorSchema,
    example: API_ERROR_EXAMPLE,
  })
  @ApiResponse({
    status: 409,
    description: 'Another outlet has this name or code.',
    standardSchema: apiErrorSchema,
  })
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createOutletSchema }) body: CreateOutletInput,
  ): Promise<Outlet> {
    return this.outlets.create(auth, body);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One outlet' })
  @ApiResponse({
    status: 200,
    standardSchema: outletSchema,
    example: OUTLET_EXAMPLE,
  })
  @ApiResponse({
    status: 404,
    description: 'No such outlet in this restaurant.',
    standardSchema: apiErrorSchema,
  })
  async get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
  ): Promise<Outlet> {
    await this.access.assert(auth, id);
    return this.outlets.get(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update an outlet',
    description:
      'Send only the fields to change. Each change is recorded with its old and new value.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: outletSchema,
    example: OUTLET_EXAMPLE,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid value. Nothing is saved.',
    standardSchema: apiErrorSchema,
    example: API_ERROR_EXAMPLE,
  })
  @ApiResponse({
    status: 409,
    description: 'Another outlet has this name or code.',
    standardSchema: apiErrorSchema,
  })
  async update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
    @Body({ schema: updateOutletSchema }) body: UpdateOutletInput,
  ): Promise<Outlet> {
    await this.access.assert(auth, id);
    return this.outlets.update(auth, id, body);
  }

  @Post(':id/deactivate')
  @RequirePermission('business.manage')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Close an outlet',
    description:
      'Nothing is deleted; its records stay. The last active outlet cannot be closed.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: outletSchema,
    example: OUTLET_EXAMPLE,
  })
  @ApiResponse({
    status: 409,
    description: 'This is the last active outlet.',
    standardSchema: apiErrorSchema,
  })
  async deactivate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
    @Body({ schema: deactivateOutletSchema }) body: DeactivateOutletInput,
  ): Promise<Outlet> {
    await this.access.assert(auth, id);
    return this.outlets.deactivate(auth, id, body.reason);
  }

  @Post(':id/activate')
  @RequirePermission('business.manage')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reopen an outlet',
    description: 'It works again with the details it had before.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: outletSchema,
    example: OUTLET_EXAMPLE,
  })
  async activate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
  ): Promise<Outlet> {
    await this.access.assert(auth, id);
    return this.outlets.activate(auth, id);
  }
}
