import { Module } from '@nestjs/common';
import {
  CategoriesController,
  ItemsController,
  TaxRatesController,
} from './menu.controller.js';
import { MenuService } from './menu.service.js';

@Module({
  controllers: [TaxRatesController, CategoriesController, ItemsController],
  providers: [MenuService],
  exports: [MenuService],
})
export class MenuModule {}
