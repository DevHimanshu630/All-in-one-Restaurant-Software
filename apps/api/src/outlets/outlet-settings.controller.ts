import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { API_ERROR_EXAMPLE, apiErrorSchema } from '../common/api-error.js';
import type { WeeklyHours } from '../common/business-time.js';
import {
  BUILT_IN_SETTINGS,
  type DefaultsResponse,
  dateSchema,
  defaultsResponseSchema,
  HOURS_EXAMPLE,
  type HoursResponse,
  hoursResponseSchema,
  OUTLET_SETTINGS_EXAMPLE,
  type OpenStatusResponse,
  type OutletSettingsResponse,
  openStatusSchema,
  outletSettingsResponseSchema,
  type SetHoursInput,
  type SetSpecialDayInput,
  type SpecialDay,
  setHoursSchema,
  setSpecialDaySchema,
  specialDaySchema,
  type UpdateDefaultsInput,
  type UpdateOutletSettingsInput,
  updateDefaultsSchema,
  updateOutletSettingsSchema,
} from './outlet-settings.schemas.js';
import { OutletAccessService } from './outlet-access.service.js';
import { OutletSettingsService } from './outlet-settings.service.js';
import { outletIdSchema } from './outlets.schemas.js';

const FORBIDDEN = {
  status: 403,
  description: 'The role may not change restaurant settings.',
  standardSchema: apiErrorSchema,
};
const INVALID = {
  status: 400,
  description: 'Invalid value. Nothing is saved.',
  standardSchema: apiErrorSchema,
  example: API_ERROR_EXAMPLE,
};
const NO_OUTLET = {
  status: 404,
  description: 'No such outlet in this restaurant.',
  standardSchema: apiErrorSchema,
};

@ApiTags('Outlet settings')
@Controller('restaurant/outlet-defaults')
@RequirePermission('restaurant.manage')
@ApiResponse(FORBIDDEN)
export class OutletDefaultsController {
  constructor(private readonly settings: OutletSettingsService) {}

  @Get()
  @ApiOperation({
    summary: 'The settings every outlet starts from',
    description:
      'An outlet uses these for every setting it has not set for itself.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: defaultsResponseSchema,
    example: { settings: BUILT_IN_SETTINGS, changed: [] },
  })
  get(): Promise<DefaultsResponse> {
    return this.settings.getDefaults();
  }

  @Patch()
  @RequirePermission('business.manage')
  @ApiOperation({
    summary: 'Change the settings every outlet starts from',
    description:
      'Send only the settings to change. `null` puts one back to its built-in value. Outlets that set their own value keep it.',
  })
  @ApiResponse({ status: 200, standardSchema: defaultsResponseSchema })
  @ApiResponse(INVALID)
  update(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: updateDefaultsSchema }) body: UpdateDefaultsInput,
  ): Promise<DefaultsResponse> {
    return this.settings.updateDefaults(auth, body);
  }
}

@ApiTags('Outlet settings')
@Controller('outlets/:id')
@ApiResponse(NO_OUTLET)
@ApiResponse({
  status: 403,
  description: 'The person is not assigned to this outlet.',
  standardSchema: apiErrorSchema,
})
export class OutletSettingsController {
  constructor(
    private readonly settings: OutletSettingsService,
    private readonly access: OutletAccessService,
  ) {}

  @Get('settings')
  @ApiOperation({
    summary: 'The settings that apply to an outlet',
    description:
      'The one place billing and order screens read how an outlet works: its own values where it has them, the restaurant defaults otherwise.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: outletSettingsResponseSchema,
    example: OUTLET_SETTINGS_EXAMPLE,
  })
  async getSettings(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
  ): Promise<OutletSettingsResponse> {
    await this.access.assert(auth, id);
    return this.settings.getSettings(id);
  }

  @Patch('settings')
  @RequirePermission('restaurant.manage')
  @ApiOperation({
    summary: "Change an outlet's settings",
    description:
      'Send only the settings to change. `null` puts one back to the restaurant default. Other outlets are not affected.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: outletSettingsResponseSchema,
    example: OUTLET_SETTINGS_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(FORBIDDEN)
  async updateSettings(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
    @Body({ schema: updateOutletSettingsSchema })
    body: UpdateOutletSettingsInput,
  ): Promise<OutletSettingsResponse> {
    await this.access.assert(auth, id);
    return this.settings.updateSettings(auth, id, body);
  }

  @Get('hours')
  @ApiOperation({
    summary: "An outlet's opening hours",
    description:
      "The weekly hours and the coming special days, in the outlet's own time. A slot whose closing time is not after its opening time ends on the next day.",
  })
  @ApiResponse({
    status: 200,
    standardSchema: hoursResponseSchema,
    example: HOURS_EXAMPLE,
  })
  async getHours(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
  ): Promise<HoursResponse> {
    await this.access.assert(auth, id);
    return this.settings.getHours(id);
  }

  @Put('hours')
  @RequirePermission('restaurant.manage')
  @ApiOperation({
    summary: "Set an outlet's weekly opening hours",
    description:
      'Replaces the whole week. A day with no slots is closed. Slots may not overlap. `weekly: null` clears the hours.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: hoursResponseSchema,
    example: HOURS_EXAMPLE,
  })
  @ApiResponse(INVALID)
  @ApiResponse(FORBIDDEN)
  async setHours(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
    @Body({ schema: setHoursSchema }) body: SetHoursInput,
  ): Promise<HoursResponse> {
    await this.access.assert(auth, id);
    return this.settings.setWeekly(auth, id, body.weekly as WeeklyHours | null);
  }

  @Put('special-days/:date')
  @RequirePermission('restaurant.manage')
  @ApiOperation({
    summary: 'Set different hours, or a closure, for one date',
    description:
      'Replaces the weekly hours on that date. No slots means closed all day.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: specialDaySchema,
    example: HOURS_EXAMPLE.specialDays[0],
  })
  @ApiResponse(INVALID)
  @ApiResponse(FORBIDDEN)
  async setSpecialDay(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
    @Param('date', { schema: dateSchema }) date: string,
    @Body({ schema: setSpecialDaySchema }) body: SetSpecialDayInput,
  ): Promise<SpecialDay> {
    await this.access.assert(auth, id);
    return this.settings.setSpecialDay(auth, id, date, body);
  }

  @Delete('special-days/:date')
  @HttpCode(204)
  @RequirePermission('restaurant.manage')
  @ApiOperation({
    summary: 'Remove a special day',
    description: 'The weekly hours apply to that date again.',
  })
  @ApiResponse({ status: 204 })
  @ApiResponse(FORBIDDEN)
  async removeSpecialDay(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
    @Param('date', { schema: dateSchema }) date: string,
  ): Promise<void> {
    await this.access.assert(auth, id);
    return this.settings.removeSpecialDay(auth, id, date);
  }

  @Get('open-status')
  @ApiOperation({
    summary: 'Whether an outlet is open now',
    description:
      'Also gives the business date a bill made now belongs to. An outlet with no hours set counts as open.',
  })
  @ApiResponse({ status: 200, standardSchema: openStatusSchema })
  async openStatus(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: outletIdSchema }) id: string,
  ): Promise<OpenStatusResponse> {
    await this.access.assert(auth, id);
    return this.settings.openStatus(id);
  }
}
