import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { API_ERROR_EXAMPLE, apiErrorSchema } from '../common/api-error.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import {
  type CashMovementInput,
  type CashRegister,
  type CashSession,
  type CloseRegisterInput,
  cashMovementSchema,
  cashRegisterSchema,
  cashSessionSchema,
  closeRegisterSchema,
  type OpenRegisterInput,
  openRegisterSchema,
} from './cash-register.schemas.js';
import { CashRegisterService } from './cash-register.service.js';

const INVALID = {
  status: 400,
  description: 'Invalid value, with one entry per field. Nothing is saved.',
  standardSchema: apiErrorSchema,
  example: API_ERROR_EXAMPLE,
};
const REGISTER = { status: 200, standardSchema: cashRegisterSchema };

@ApiTags('Billing: cash register')
@Controller('outlets/:outletId/cash-register')
@RequirePermission('billing.use')
@ApiResponse({
  status: 403,
  description:
    'The role may not bill, or the person is not assigned to this outlet.',
  standardSchema: apiErrorSchema,
})
@ApiResponse({
  status: 404,
  description: 'No such outlet in this restaurant.',
  standardSchema: apiErrorSchema,
})
export class CashRegisterController {
  constructor(private readonly register: CashRegisterService) {}

  @Get()
  @ApiOperation({
    summary: 'The cash register of an outlet',
    description:
      'The open session with what the drawer should hold now (opening cash + cash sales - cash refunds + cash in - cash out), or `session: null` when it is closed.',
  })
  @ApiResponse(REGISTER)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<CashRegister> {
    return this.register.get(auth, outletId);
  }

  @Post('open')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Open the cash register',
    description:
      'Starts a session with the cash that is in the drawer. An outlet has one drawer: it cannot be opened twice.',
  })
  @ApiResponse(REGISTER)
  @ApiResponse(INVALID)
  @ApiResponse({
    status: 409,
    description: 'Already open.',
    standardSchema: apiErrorSchema,
  })
  open(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: openRegisterSchema }) body: OpenRegisterInput,
  ): Promise<CashRegister> {
    return this.register.open(auth, outletId, body);
  }

  @Post('movements')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Put cash in or take cash out',
    description:
      'Cash that is not a sale: more change, a supplier paid from the drawer. Always with a reason. Cash out cannot be more than the drawer holds.',
  })
  @ApiResponse(REGISTER)
  @ApiResponse(INVALID)
  @ApiResponse({
    status: 409,
    description: 'The register is closed.',
    standardSchema: apiErrorSchema,
  })
  move(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: cashMovementSchema }) body: CashMovementInput,
  ): Promise<CashRegister> {
    return this.register.move(auth, outletId, body);
  }

  @Post('close')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Close the cash register',
    description:
      'Send the cash counted. The expected cash and the difference are worked out and kept; a closed session never changes. A difference needs a note.',
  })
  @ApiResponse({ status: 200, standardSchema: cashSessionSchema })
  @ApiResponse(INVALID)
  @ApiResponse({
    status: 409,
    description: 'The register is not open.',
    standardSchema: apiErrorSchema,
  })
  close(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: closeRegisterSchema }) body: CloseRegisterInput,
  ): Promise<CashSession> {
    return this.register.close(auth, outletId, body);
  }

  @Get('sessions')
  @RequirePermission('billing.manage')
  @ApiOperation({
    summary: 'Closed cash register sessions',
    description:
      'The last 60, newest first, with expected cash, counted cash and the difference. For managers and owners.',
  })
  @ApiResponse({ status: 200, standardSchema: z.array(cashSessionSchema) })
  history(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Promise<CashSession[]> {
    return this.register.history(auth, outletId);
  }
}
