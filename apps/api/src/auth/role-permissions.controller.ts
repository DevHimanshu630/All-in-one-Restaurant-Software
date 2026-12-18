import { Body, Controller, Delete, Get, Param, Put } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { apiErrorSchema } from '../common/api-error.js';
import { CurrentAuth, RequirePermission } from './auth.decorators.js';
import type { AuthContext } from './auth.types.js';
import type { EditableRole } from './permissions.js';
import {
  editableRoleSchema,
  type RolePermissions,
  RolePermissionsService,
  rolePermissionsSchema,
  type SetRolePermissionsInput,
  setRolePermissionsSchema,
} from './role-permissions.service.js';

const OWNER = {
  status: 403,
  description: 'Only an owner can change what a role may do.',
  standardSchema: apiErrorSchema,
};

@ApiTags('Roles and permissions')
@Controller('roles')
export class RolePermissionsController {
  constructor(private readonly roles: RolePermissionsService) {}

  @Get()
  @RequirePermission('staff.manage')
  @ApiOperation({
    summary: 'What each role may do',
    description:
      "Every permission, grouped by the part of the software it belongs to, and the permissions each role has in this restaurant. The signed-in person's own permissions come with `GET /auth/me`.",
  })
  @ApiResponse({ status: 200, standardSchema: rolePermissionsSchema })
  get(): Promise<RolePermissions> {
    return this.roles.get();
  }

  @Put(':role/permissions')
  @RequirePermission('business.manage')
  @ApiOperation({
    summary: 'Set what a role may do',
    description:
      "Send the complete list for the role; anything left out is switched off. The owner role cannot be changed, and managing the business and the subscription cannot be given to another role. The change applies to that role's very next request, and only in this restaurant. It is written to the activity log.",
  })
  @ApiResponse({ status: 200, standardSchema: rolePermissionsSchema })
  @ApiResponse(OWNER)
  set(
    @CurrentAuth() auth: AuthContext,
    @Param('role', { schema: editableRoleSchema }) role: EditableRole,
    @Body({ schema: setRolePermissionsSchema }) body: SetRolePermissionsInput,
  ): Promise<RolePermissions> {
    return this.roles.set(auth, role, body.permissions);
  }

  @Delete(':role/permissions')
  @RequirePermission('business.manage')
  @ApiOperation({
    summary: 'Put a role back to its built-in permissions',
  })
  @ApiResponse({ status: 200, standardSchema: rolePermissionsSchema })
  @ApiResponse(OWNER)
  reset(
    @CurrentAuth() auth: AuthContext,
    @Param('role', { schema: editableRoleSchema }) role: EditableRole,
  ): Promise<RolePermissions> {
    return this.roles.set(auth, role, null);
  }
}
