import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { OutletsModule } from '../outlets/outlets.module.js';
import { KitchenStockService } from './kitchen-stock.service.js';
import { RecipeCostsService } from './recipe-costs.service.js';
import { RecipeReportsService } from './recipe-reports.service.js';
import {
  OutletRecipesController,
  RecipesController,
} from './recipes.controller.js';
import { RecipesService } from './recipes.service.js';
import { SaleStockService } from './sale-stock.service.js';

/**
 * Recipes: what each dish is made of, what that costs, and what a sale
 * takes from the stock. Billing tells `SaleStockService` about every bill.
 */
@Module({
  imports: [OutletsModule, InventoryModule],
  controllers: [RecipesController, OutletRecipesController],
  providers: [
    RecipesService,
    SaleStockService,
    RecipeCostsService,
    KitchenStockService,
    RecipeReportsService,
  ],
  exports: [SaleStockService, RecipeCostsService],
})
export class RecipesModule {}
