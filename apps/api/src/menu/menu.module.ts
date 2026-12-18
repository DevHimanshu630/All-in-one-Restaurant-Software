import { Module } from '@nestjs/common';
import { OutletsModule } from '../outlets/outlets.module.js';
import { FilesModule } from '../storage/files.module.js';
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
import { OutletMenuController } from './outlet-menu.controller.js';
import { OutletMenuService } from './outlet-menu.service.js';

@Module({
  imports: [OutletsModule, FilesModule],
  controllers: [
    TaxRatesController,
    CategoriesController,
    ItemsController,
    ItemExtrasController,
    ModifierGroupsController,
    OutletMenuController,
  ],
  providers: [MenuService, MenuExtrasService, OutletMenuService],
  exports: [MenuService, MenuExtrasService, OutletMenuService],
})
export class MenuModule {}
