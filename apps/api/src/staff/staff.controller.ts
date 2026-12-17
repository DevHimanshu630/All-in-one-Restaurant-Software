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
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { apiErrorSchema } from '../common/api-error.js';
import type { Paginated } from '../common/pagination.js';
import {
  type ChangeRoleInput,
  changeRoleSchema,
  type CreateStaffInput,
  createStaffSchema,
  type DeactivateInput,
  deactivateSchema,
  type ListStaffQuery,
  listStaffQuery,
  type SetOutletsInput,
  setOutletsSchema,
  STAFF_EXAMPLE,
  type Staff,
  staffIdSchema,
  staffListSchema,
  staffSchema,
  type StaffWithPassword,
  staffWithPasswordSchema,
} from './staff.schemas.js';
import { StaffService } from './staff.service.js';

const WITH_PASSWORD_EXAMPLE = {
  staff: STAFF_EXAMPLE,
  temporaryPassword: 'kmrt-7xpw-3hnq',
};

@ApiTags('Staff')
@Controller('staff')
@RequirePermission('staff.manage')
@ApiResponse({
  status: 403,
  description:
    'The role does not include staff management, or the action is not allowed on this person.',
  standardSchema: apiErrorSchema,
})
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @ApiOperation({
    summary: 'List the people who can sign in to this restaurant',
    description:
      'An owner sees everyone. A manager sees the people who work at an outlet the manager works at, the owners, and themselves.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: staffListSchema,
    example: {
      data: [STAFF_EXAMPLE],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    },
  })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: listStaffQuery }) query: ListStaffQuery,
  ): Promise<Paginated<Staff>> {
    return this.staff.list(auth, query);
  }

  @Post()
  @ApiOperation({
    summary: 'Add a staff member',
    description:
      'Returns a temporary password once. The person must choose their own password the first time they sign in.',
  })
  @ApiResponse({
    status: 201,
    standardSchema: staffWithPasswordSchema,
    example: WITH_PASSWORD_EXAMPLE,
  })
  @ApiResponse({
    status: 409,
    description: 'The email or mobile number is already used.',
    standardSchema: apiErrorSchema,
  })
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createStaffSchema }) body: CreateStaffInput,
  ): Promise<StaffWithPassword> {
    return this.staff.create(auth, body);
  }

  @Patch(':id/role')
  @ApiOperation({
    summary: "Change a staff member's role",
    description: 'Takes effect on their next request.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: staffSchema,
    example: STAFF_EXAMPLE,
  })
  @ApiResponse({
    status: 409,
    description: 'This would leave the restaurant without an active owner.',
    standardSchema: apiErrorSchema,
  })
  changeRole(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: staffIdSchema }) id: string,
    @Body({ schema: changeRoleSchema }) body: ChangeRoleInput,
  ): Promise<Staff> {
    return this.staff.changeRole(auth, id, body.role);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Switch a staff account off',
    description:
      'The person is signed out everywhere at once. Their past records stay.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: staffSchema,
    example: STAFF_EXAMPLE,
  })
  @ApiResponse({
    status: 409,
    description: 'This would leave the restaurant without an active owner.',
    standardSchema: apiErrorSchema,
  })
  deactivate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: staffIdSchema }) id: string,
    @Body({ schema: deactivateSchema }) body: DeactivateInput,
  ): Promise<Staff> {
    return this.staff.deactivate(auth, id, body.reason);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Switch a staff account back on',
    description: 'The person keeps the same role.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: staffSchema,
    example: STAFF_EXAMPLE,
  })
  reactivate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: staffIdSchema }) id: string,
  ): Promise<Staff> {
    return this.staff.reactivate(auth, id);
  }

  @Post(':id/sign-out')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Sign a staff member out on every device',
    description:
      'For a lost or shared device. They can sign in again with their password.',
  })
  @ApiResponse({ status: 200, description: 'How many sessions were ended.' })
  signOut(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: staffIdSchema }) id: string,
  ): Promise<{ ended: number }> {
    return this.staff.signOutEverywhere(auth, id);
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Give a staff member a new temporary password',
    description: 'Signs the person out everywhere. Returned once.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: staffWithPasswordSchema,
    example: WITH_PASSWORD_EXAMPLE,
  })
  resetPassword(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: staffIdSchema }) id: string,
  ): Promise<StaffWithPassword> {
    return this.staff.resetPassword(auth, id);
  }

  @Put(':id/outlets')
  @ApiOperation({
    summary: 'Set the outlets a staff member works at',
    description:
      'Replaces the whole list. The person can only see and change the outlets listed here; it takes effect on their next request. An owner has every outlet and cannot be assigned.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: staffSchema,
    example: STAFF_EXAMPLE,
  })
  @ApiResponse({
    status: 400,
    description: 'An outlet does not exist in this restaurant.',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: 409,
    description: 'The person is an owner.',
    standardSchema: apiErrorSchema,
  })
  setOutlets(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: staffIdSchema }) id: string,
    @Body({ schema: setOutletsSchema }) body: SetOutletsInput,
  ): Promise<Staff> {
    return this.staff.setOutlets(auth, id, body.outletIds);
  }
}
