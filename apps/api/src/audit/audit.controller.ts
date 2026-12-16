import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../auth/auth.decorators.js';
import { apiErrorSchema } from '../common/api-error.js';
import type { Paginated } from '../common/pagination.js';
import {
  AUDIT_EXAMPLE,
  type AuditEntry,
  auditListSchema,
  type ListAuditQuery,
  listAuditQuery,
} from './audit.schemas.js';
import { AuditService } from './audit.service.js';

@ApiTags('Activity log')
@Controller('audit-logs')
@RequirePermission('audit.view')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @ApiOperation({
    summary: 'History of sign-ins and changes in this restaurant',
    description:
      'Newest first. Filter by type, person and date (dates are days in India time). Entries can only be read: nothing can edit or delete them.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: auditListSchema,
    example: {
      data: [AUDIT_EXAMPLE],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    },
  })
  @ApiResponse({
    status: 403,
    description: 'The role may not view the activity log.',
    standardSchema: apiErrorSchema,
  })
  list(
    @Query({ schema: listAuditQuery }) query: ListAuditQuery,
  ): Promise<Paginated<AuditEntry>> {
    return this.audit.list(query);
  }
}
