import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { apiErrorSchema } from '../common/api-error.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import { KitchenStockService } from './kitchen-stock.service.js';
import { RecipeCostsService } from './recipe-costs.service.js';
import { RecipeReportsService } from './recipe-reports.service.js';
import {
  type ConsumptionQuery,
  type CopyRecipeInput,
  type CostChangesQuery,
  type CreateProductionInput,
  type CreateRecipeInput,
  type CreateSubstituteInput,
  consumptionQuery,
  copyRecipeSchema,
  costChangesQuery,
  createProductionSchema,
  createRecipeSchema,
  createSubstituteSchema,
  type DeductionsQuery,
  deductionsQuery,
  type OutletQuery,
  outletQuery,
  type PageQuery,
  type ProfitabilityQuery,
  pageQuery,
  productionIdSchema,
  profitabilityQuery,
  type ReasonInput,
  reasonSchema,
  recipeIdSchema,
  type SaveRecipeInput,
  type StartSubstitutionInput,
  saveRecipeSchema,
  startSubstitutionSchema,
  substituteIdSchema,
  substitutionIdSchema,
  type TargetsQuery,
  targetsQuery,
} from './recipes.schemas.js';
import { RecipesService } from './recipes.service.js';
import { SaleStockService } from './sale-stock.service.js';
import { RequireFeature } from '../subscriptions/subscription.decorators.js';

const MISSING = {
  status: 404,
  description: 'Not found in this restaurant.',
  standardSchema: apiErrorSchema,
};
const CONFLICT = (description: string) => ({
  status: 409,
  description,
  standardSchema: apiErrorSchema,
});
const VIEW = ['recipes.view', 'recipes.manage'] as const;
const retrySchema = z.object({
  ids: z.array(z.uuid()).max(500).optional(),
});

@ApiTags('Recipes')
@Controller('recipes')
@RequireFeature('recipes')
export class RecipesController {
  constructor(
    private readonly recipes: RecipesService,
    private readonly kitchen: KitchenStockService,
  ) {}

  @Get('targets')
  @RequirePermission(...VIEW)
  @ApiOperation({
    summary: 'Everything a recipe can be written for',
    description:
      'Menu items and their sizes, add-ons, or semi-finished stock items, each with its recipe or the fact that it has none. With `outletId` and the permission to see costs, also the cost and food cost percentage at that outlet. Food cost is measured against the price without GST.',
  })
  targets(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: targetsQuery }) query: TargetsQuery,
  ) {
    return this.recipes.targets(auth, query);
  }

  @Get('substitutes')
  @RequirePermission(...VIEW)
  @ApiOperation({
    summary: 'Ingredients that may stand in for others',
    description: 'With `outletId`, also which ones that outlet is using now.',
  })
  substitutes(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: outletQuery }) query: OutletQuery,
  ) {
    return this.kitchen.substitutes(auth, query.outletId);
  }

  @Post('substitutes')
  @RequirePermission('recipes.manage')
  @ApiOperation({ summary: 'Allow one ingredient to stand in for another' })
  @ApiResponse(CONFLICT('`SUBSTITUTE_EXISTS`'))
  createSubstitute(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createSubstituteSchema }) body: CreateSubstituteInput,
  ) {
    return this.kitchen.createSubstitute(auth, body);
  }

  @Delete('substitutes/:substituteId')
  @HttpCode(204)
  @RequirePermission('recipes.manage')
  @ApiOperation({ summary: 'Remove a substitute' })
  @ApiResponse(CONFLICT('`SUBSTITUTE_IN_USE`: an outlet is using it now.'))
  removeSubstitute(
    @CurrentAuth() auth: AuthContext,
    @Param('substituteId', { schema: substituteIdSchema }) id: string,
  ) {
    return this.kitchen.removeSubstitute(auth, id);
  }

  @Get('productions/:productionId')
  @RequirePermission(...VIEW)
  @ApiOperation({ summary: 'One production with what it used' })
  @ApiResponse(MISSING)
  production(
    @CurrentAuth() auth: AuthContext,
    @Param('productionId', { schema: productionIdSchema }) id: string,
  ) {
    return this.kitchen.production(auth, id);
  }

  @Post('productions/:productionId/reverse')
  @HttpCode(200)
  @RequirePermission('recipes.manage')
  @ApiOperation({
    summary: 'Take a production back',
    description:
      'A production is never edited. Taking it back removes what was made and returns its ingredients.',
  })
  @ApiResponse(
    CONFLICT(
      '`PRODUCTION_USED`: part of what was made is already used. `PRODUCTION_REVERSED`.',
    ),
  )
  reverseProduction(
    @CurrentAuth() auth: AuthContext,
    @Param('productionId', { schema: productionIdSchema }) id: string,
    @Body({ schema: reasonSchema }) body: ReasonInput,
  ) {
    return this.kitchen.reverse(auth, id, body.reason);
  }

  @Post()
  @RequirePermission('recipes.manage')
  @ApiOperation({
    summary: 'Create a recipe',
    description:
      'For a dish (optionally one size), an add-on or a semi-finished stock item. Saved as a draft unless `activate` is set.',
  })
  @ApiResponse(CONFLICT('`RECIPE_EXISTS`, `RECIPE_CIRCULAR`, `RECIPE_EMPTY`'))
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createRecipeSchema }) body: CreateRecipeInput,
    @Query({ schema: outletQuery }) query: OutletQuery,
  ) {
    return this.recipes.create(auth, body, query.outletId);
  }

  @Get(':recipeId')
  @RequirePermission(...VIEW)
  @ApiOperation({
    summary: 'One recipe with its ingredients, cost and versions',
  })
  @ApiResponse(MISSING)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('recipeId', { schema: recipeIdSchema }) recipeId: string,
    @Query({ schema: outletQuery }) query: OutletQuery,
  ) {
    return this.recipes.get(auth, recipeId, query.outletId);
  }

  @Put(':recipeId')
  @RequirePermission('recipes.manage')
  @ApiOperation({
    summary: 'Save a recipe',
    description:
      'A draft is changed where it is. A recipe in use is never changed: the response is a new version, and the old one stays to be read.',
  })
  @ApiResponse(MISSING)
  @ApiResponse(CONFLICT('`RECIPE_SUPERSEDED`, `RECIPE_CIRCULAR`'))
  save(
    @CurrentAuth() auth: AuthContext,
    @Param('recipeId', { schema: recipeIdSchema }) recipeId: string,
    @Body({ schema: saveRecipeSchema }) body: SaveRecipeInput,
    @Query({ schema: outletQuery }) query: OutletQuery,
  ) {
    return this.recipes.save(auth, recipeId, body, query.outletId);
  }

  @Post(':recipeId/activate')
  @HttpCode(200)
  @RequirePermission('recipes.manage')
  @ApiOperation({ summary: 'Put a recipe in use' })
  @ApiResponse(CONFLICT('`RECIPE_EMPTY`, `RECIPE_NO_BASE`'))
  activate(
    @CurrentAuth() auth: AuthContext,
    @Param('recipeId', { schema: recipeIdSchema }) recipeId: string,
    @Query({ schema: outletQuery }) query: OutletQuery,
  ) {
    return this.recipes.activate(auth, recipeId, query.outletId);
  }

  @Post(':recipeId/archive')
  @HttpCode(200)
  @RequirePermission('recipes.manage')
  @ApiOperation({
    summary: 'Archive a recipe',
    description: 'It is no longer used for costing or for stock deduction.',
  })
  archive(
    @CurrentAuth() auth: AuthContext,
    @Param('recipeId', { schema: recipeIdSchema }) recipeId: string,
    @Query({ schema: outletQuery }) query: OutletQuery,
  ) {
    return this.recipes.archive(auth, recipeId, query.outletId);
  }

  @Post(':recipeId/copy')
  @RequirePermission('recipes.manage')
  @ApiOperation({ summary: 'Copy a recipe to another dish as a draft' })
  @ApiResponse(CONFLICT('`RECIPE_EXISTS`'))
  copy(
    @CurrentAuth() auth: AuthContext,
    @Param('recipeId', { schema: recipeIdSchema }) recipeId: string,
    @Body({ schema: copyRecipeSchema }) body: CopyRecipeInput,
  ) {
    return this.recipes.copy(auth, recipeId, body);
  }
}

@ApiTags('Recipes')
@Controller('outlets/:outletId/recipes')
@RequireFeature('recipes')
export class OutletRecipesController {
  constructor(
    private readonly kitchen: KitchenStockService,
    private readonly costs: RecipeCostsService,
    private readonly sales: SaleStockService,
    private readonly reports: RecipeReportsService,
  ) {}

  @Get('substitutions')
  @RequirePermission(...VIEW)
  @ApiOperation({ summary: 'When this outlet used substitutes' })
  substitutions(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: pageQuery }) query: PageQuery,
  ) {
    return this.kitchen.history(auth, outletId, query);
  }

  @Post('substitutions')
  @RequirePermission('recipes.manage')
  @ApiOperation({
    summary: 'Start using a substitute at this outlet',
    description:
      'From now on sales here take the substitute from stock instead of the ingredient. Other outlets are not affected.',
  })
  @ApiResponse(CONFLICT('`SUBSTITUTION_ACTIVE`'))
  start(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: startSubstitutionSchema }) body: StartSubstitutionInput,
  ) {
    return this.kitchen.start(auth, outletId, body);
  }

  @Post('substitutions/:substitutionId/end')
  @HttpCode(204)
  @RequirePermission('recipes.manage')
  @ApiOperation({ summary: 'Stop using a substitute' })
  end(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Param('substitutionId', { schema: substitutionIdSchema }) id: string,
  ) {
    return this.kitchen.end(auth, outletId, id);
  }

  @Get('productions')
  @RequirePermission(...VIEW)
  @ApiOperation({ summary: 'Preparations made at this outlet' })
  productions(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: pageQuery }) query: PageQuery,
  ) {
    return this.kitchen.productions(auth, outletId, query);
  }

  @Post('productions')
  @RequirePermission('recipes.manage')
  @ApiOperation({
    summary: 'Record that a preparation was made',
    description:
      'Takes the ingredients of the recipe out of stock and adds the preparation, valued at what the ingredients cost.',
  })
  @ApiResponse(CONFLICT('`INSUFFICIENT_STOCK`, `PRODUCTION_NOT_STOCKED`'))
  produce(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: createProductionSchema }) body: CreateProductionInput,
  ) {
    return this.kitchen.produce(auth, outletId, body);
  }

  @Get('cost-changes')
  @RequirePermission(...VIEW)
  @ApiOperation({
    summary: 'Recipes whose cost changed',
    description: 'Needs the permission to see costs.',
  })
  costChanges(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: costChangesQuery }) query: CostChangesQuery,
  ) {
    return this.costs.changes(auth, outletId, query);
  }

  @Get('deductions')
  @RequirePermission(...VIEW)
  @ApiOperation({
    summary: 'Sales whose stock was not deducted',
    description: 'A dish with no recipe, or a deduction that failed.',
  })
  deductions(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: deductionsQuery }) query: DeductionsQuery,
  ) {
    return this.sales.list(auth, outletId, query);
  }

  @Post('deductions/retry')
  @HttpCode(200)
  @RequirePermission('recipes.manage')
  @ApiOperation({
    summary: 'Deduct again with the recipes as they are now',
    description:
      'For sales made before a dish had its recipe. Without `ids`, every listed sale of the outlet.',
  })
  retry(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: retrySchema }) body: z.infer<typeof retrySchema>,
  ) {
    return this.sales.retry(auth, outletId, body.ids);
  }

  @Get('profitability')
  @RequirePermission(...VIEW)
  @ApiOperation({
    summary: 'Profit by dish',
    description:
      'Price without GST, recipe cost and gross profit of each dish, and for a period what was sold and what its ingredients cost when it was sold. Needs the permission to see costs.',
  })
  profitability(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: profitabilityQuery }) query: ProfitabilityQuery,
  ) {
    return this.reports.profitability(auth, outletId, query);
  }

  @Get('consumption')
  @RequirePermission(...VIEW)
  @ApiOperation({
    summary: 'Theoretical against actual consumption',
    description:
      'Between two approved stock counts: what the recipes say was used, what really left the stock, the wastage recorded and what is unexplained.',
  })
  consumption(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: consumptionQuery }) query: ConsumptionQuery,
  ) {
    return this.reports.consumption(auth, outletId, query);
  }
}
