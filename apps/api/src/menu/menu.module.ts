import { Module } from '@nestjs/common';
import { OutletsModule } from '../outlets/outlets.module.js';
import {
  ItemExtrasController,
  ModifierGroupsController,
} from './menu-extras.controller.js';
import { MenuExtrasService } from './menu-extras.service.js';
import {
  CategoriesController,
  ItemsController,
  TaxRatesController,
} from './menu.controller.js';
import { MenuService } from './menu.service.js';

@Module({
  imports: [OutletsModule],
  controllers: [
    TaxRatesController,
    CategoriesController,
    ItemsController,
    ItemExtrasController,
    ModifierGroupsController,
  ],
  providers: [MenuService, MenuExtrasService],
  exports: [MenuService, MenuExtrasService],
})
export class MenuModule {}
