import { Module } from '@nestjs/common';
import { OutletsModule } from '../outlets/outlets.module.js';
import { CatalogService } from './catalog.service.js';
import { CountsService } from './counts.service.js';
import { DeductionsService } from './deductions.service.js';
import { DocumentsService } from './documents.service.js';
import {
  InventoryController,
  OutletInventoryController,
} from './inventory.controller.js';
import { LedgerService } from './ledger.service.js';
import { StockService } from './stock.service.js';
import { TransfersService } from './transfers.service.js';

/**
 * Stock: what the restaurant keeps, how much each outlet holds and every
 * movement that changed it. Other modules change stock through
 * `LedgerService` and `DeductionsService`, never by writing the tables.
 */
@Module({
  imports: [OutletsModule],
  controllers: [InventoryController, OutletInventoryController],
  providers: [
    LedgerService,
    CatalogService,
    DocumentsService,
    CountsService,
    TransfersService,
    StockService,
    DeductionsService,
  ],
  exports: [LedgerService, DeductionsService],
})
export class InventoryModule {}
