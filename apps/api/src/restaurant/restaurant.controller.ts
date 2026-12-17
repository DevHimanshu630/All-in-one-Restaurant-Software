import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { API_ERROR_EXAMPLE, apiErrorSchema } from '../common/api-error.js';
import {
  type Onboarding,
  onboardingSchema,
  type SetOnboardingStepInput,
  setOnboardingStepSchema,
  RESTAURANT_EXAMPLE,
  type Restaurant,
  restaurantSchema,
  type UpdateRestaurantInput,
  updateRestaurantSchema,
} from './restaurant.schemas.js';
import { RestaurantService } from './restaurant.service.js';

@ApiTags('Restaurant')
@Controller('restaurant')
@RequirePermission('restaurant.manage')
@ApiResponse({
  status: 403,
  description: 'The role may not manage restaurant settings.',
  standardSchema: apiErrorSchema,
})
export class RestaurantController {
  constructor(private readonly restaurant: RestaurantService) {}

  @Get()
  @ApiOperation({
    summary: "The restaurant's profile",
    description:
      'Business details and registered address, used on bills and reports.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: restaurantSchema,
    example: RESTAURANT_EXAMPLE,
  })
  get(): Promise<Restaurant> {
    return this.restaurant.get();
  }

  @Patch()
  @RequirePermission('business.manage')
  @ApiOperation({
    summary: "Update the restaurant's profile",
    description:
      'Send only the fields to change. Each change is recorded with its old and new value. Bills already issued keep the details they were printed with.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: restaurantSchema,
    example: RESTAURANT_EXAMPLE,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid value, with one entry per field. Nothing is saved.',
    standardSchema: apiErrorSchema,
    example: API_ERROR_EXAMPLE,
  })
  update(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: updateRestaurantSchema }) body: UpdateRestaurantInput,
  ): Promise<Restaurant> {
    return this.restaurant.update(auth, body);
  }

  @Get('onboarding')
  @ApiOperation({
    summary: 'How far the setup wizard has got',
    description: 'Lets the wizard continue from the last finished step.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: onboardingSchema,
    example: { step: 1, completed: false },
  })
  onboarding(): Promise<Onboarding> {
    return this.restaurant.onboarding();
  }

  @Put('onboarding')
  @RequirePermission('business.manage')
  @ApiOperation({
    summary: 'Record that a wizard step is finished',
    description: 'Progress never goes backwards.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: onboardingSchema,
    example: { step: 2, completed: false },
  })
  finishStep(
    @Body({ schema: setOnboardingStepSchema }) body: SetOnboardingStepInput,
  ): Promise<Onboarding> {
    return this.restaurant.finishOnboardingStep(body.step);
  }

  @Post('onboarding/complete')
  @RequirePermission('business.manage')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Finish the setup wizard',
    description:
      'Needs a complete restaurant profile. After this the wizard is not shown again.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: onboardingSchema,
    example: { step: 3, completed: true },
  })
  @ApiResponse({
    status: 409,
    description: 'The restaurant profile is not complete yet.',
    standardSchema: apiErrorSchema,
  })
  complete(@CurrentAuth() auth: AuthContext): Promise<Onboarding> {
    return this.restaurant.completeOnboarding(auth);
  }
}
