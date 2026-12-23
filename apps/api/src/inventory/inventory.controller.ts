import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, RequirePermission } from '../auth/auth.decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { apiErrorSchema } from '../common/api-error.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import { CatalogService } from './catalog.service.js';
import { CountsService } from './counts.service.js';
import { DocumentsService } from './documents.service.js';
import {
  type BatchesQuery,
  batchesQuery,
  batchIdSchema,
  categoryIdSchema,
  type CountLinesInput,
  countIdSchema,
  countLinesSchema,
  countsQuery,
  type CreateAdjustmentInput,
  type CreateCategoryInput,
  type CreateCountInput,
  type CreateItemInput,
  type CreatePurchaseInput,
  type CreateReasonInput,
  type CreateTransferInput,
  type CreateWastageInput,
  createAdjustmentSchema,
  createCategorySchema,
  createCountSchema,
  createItemSchema,
  createPurchaseSchema,
  createReasonSchema,
  createTransferSchema,
  createWastageSchema,
  type DecisionInput,
  decisionSchema,
  type EntriesQuery,
  entriesQuery,
  entryIdSchema,
  type ItemsQuery,
  itemIdSchema,
  itemsQuery,
  type MovementsQuery,
  movementsQuery,
  type OpeningInput,
  openingSchema,
  type PackUnitInput,
  type PageQuery,
  packUnitIdSchema,
  packUnitSchema,
  type PurchasesQuery,
  purchaseIdSchema,
  purchasesQuery,
  type ReasonInput,
  type ReceiveTransferInput,
  type ReportQuery,
  reasonIdSchema,
  reasonSchema,
  receiveTransferSchema,
  rejectSchema,
  reportQuery,
  type SetLevelsInput,
  type StockQuery,
  setLevelsSchema,
  stockQuery,
  type TransfersQuery,
  transferIdSchema,
  transfersQuery,
  type UpdateCategoryInput,
  type UpdateItemInput,
  type UpdatePackUnitInput,
  type UpdateReasonInput,
  type UpdateTransferInput,
  updateCategorySchema,
  updateItemSchema,
  updatePackUnitSchema,
  updateReasonSchema,
  updateTransferSchema,
  type ValuationQuery,
  valuationQuery,
  type WriteOffInput,
  writeOffSchema,
} from './inventory.schemas.js';
import { STANDARD_UNITS } from './quantity.js';
import { StockService } from './stock.service.js';
import { TransfersService } from './transfers.service.js';
import { RequireFeature } from '../subscriptions/subscription.decorators.js';

const FORBIDDEN = {
  status: 403,
  description:
    'The role does not have the permission, or the person is not assigned to this outlet.',
  standardSchema: apiErrorSchema,
};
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

/** Anyone who works with stock needs to look items up. */
const LOOK_UP = [
  'inventory.view',
  'inventory.manage',
  'inventory.wastage',
  'recipes.view',
  'recipes.manage',
  'purchasing.request',
  'purchasing.manage',
] as const;

@ApiTags('Inventory')
@Controller('inventory')
@RequireFeature('inventory')
export class InventoryController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly documents: DocumentsService,
    private readonly counts: CountsService,
    private readonly transfers: TransfersService,
    private readonly stock: StockService,
  ) {}

  @Get('outlets')
  @RequirePermission('inventory.view', 'inventory.manage')
  @ApiOperation({
    summary: 'Outlets a transfer can be sent to',
    description:
      'The names of every open outlet of the restaurant, including ones the person does not work at.',
  })
  outlets() {
    return this.catalog.outlets();
  }

  // --- Categories -----------------------------------------------------------

  @Get('categories')
  @RequirePermission(...LOOK_UP)
  @ApiOperation({
    summary: 'List inventory categories',
    description:
      'Categories are shared by every outlet of the restaurant. They can be nested one level deep.',
  })
  categories() {
    return this.catalog.categories();
  }

  @Post('categories')
  @RequirePermission('inventory.manage')
  @ApiOperation({ summary: 'Add an inventory category' })
  @ApiResponse(FORBIDDEN)
  @ApiResponse(
    CONFLICT('`CATEGORY_NAME_TAKEN`: the name is used under the same parent.'),
  )
  createCategory(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createCategorySchema }) body: CreateCategoryInput,
  ) {
    return this.catalog.createCategory(auth, body);
  }

  @Patch('categories/:categoryId')
  @RequirePermission('inventory.manage')
  @ApiOperation({ summary: 'Rename, move or switch off a category' })
  @ApiResponse(MISSING)
  updateCategory(
    @CurrentAuth() auth: AuthContext,
    @Param('categoryId', { schema: categoryIdSchema }) categoryId: string,
    @Body({ schema: updateCategorySchema }) body: UpdateCategoryInput,
  ) {
    return this.catalog.updateCategory(auth, categoryId, body);
  }

  @Delete('categories/:categoryId')
  @HttpCode(204)
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Delete an empty category',
    description: 'A category that has items can only be switched off.',
  })
  @ApiResponse(CONFLICT('`CATEGORY_IN_USE`: the category has items.'))
  deleteCategory(
    @CurrentAuth() auth: AuthContext,
    @Param('categoryId', { schema: categoryIdSchema }) categoryId: string,
  ) {
    return this.catalog.deleteCategory(auth, categoryId);
  }

  // --- Items and units ------------------------------------------------------

  @Get('units')
  @RequirePermission(...LOOK_UP)
  @ApiOperation({
    summary: 'The standard units',
    description:
      'Weight, volume and count. Quantities are stored in the base unit of the group: gram, millilitre or piece.',
  })
  units() {
    return STANDARD_UNITS;
  }

  @Get('items')
  @RequirePermission(...LOOK_UP)
  @ApiOperation({ summary: 'List and search inventory items' })
  items(@Query({ schema: itemsQuery }) query: ItemsQuery) {
    return this.catalog.items(query);
  }

  @Post('items')
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Add an inventory item',
    description:
      'An item has no quantity of its own: stock comes only from stock movements. Leave `code` out to get the next free code.',
  })
  @ApiResponse(
    CONFLICT('`ITEM_CODE_TAKEN` or `ITEM_NAME_TAKEN`: already used here.'),
  )
  createItem(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createItemSchema }) body: CreateItemInput,
  ) {
    return this.catalog.createItem(auth, body);
  }

  @Get('items/:itemId')
  @RequirePermission(...LOOK_UP)
  @ApiOperation({ summary: 'One inventory item' })
  @ApiResponse(MISSING)
  item(@Param('itemId', { schema: itemIdSchema }) itemId: string) {
    return this.catalog.item(itemId);
  }

  @Patch('items/:itemId')
  @RequirePermission('inventory.manage')
  @ApiOperation({ summary: 'Change or switch off an item' })
  @ApiResponse(
    CONFLICT(
      '`ITEM_HAS_MOVEMENTS`: the base unit cannot change once the item has stock movements. `ITEM_HAS_STOCK`: batch tracking cannot change while an outlet holds stock.',
    ),
  )
  updateItem(
    @CurrentAuth() auth: AuthContext,
    @Param('itemId', { schema: itemIdSchema }) itemId: string,
    @Body({ schema: updateItemSchema }) body: UpdateItemInput,
  ) {
    return this.catalog.updateItem(auth, itemId, body);
  }

  @Delete('items/:itemId')
  @HttpCode(204)
  @RequirePermission('inventory.manage')
  @ApiOperation({ summary: 'Delete an item that was never used' })
  @ApiResponse(CONFLICT('`ITEM_HAS_MOVEMENTS`: it can only be switched off.'))
  deleteItem(
    @CurrentAuth() auth: AuthContext,
    @Param('itemId', { schema: itemIdSchema }) itemId: string,
  ) {
    return this.catalog.deleteItem(auth, itemId);
  }

  @Post('items/:itemId/packs')
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Add a pack of an item',
    description: 'For example 1 bag = 25 kg, 1 box = 12 pieces.',
  })
  createPack(
    @CurrentAuth() auth: AuthContext,
    @Param('itemId', { schema: itemIdSchema }) itemId: string,
    @Body({ schema: packUnitSchema }) body: PackUnitInput,
  ) {
    return this.catalog.createPack(auth, itemId, body);
  }

  @Patch('packs/:packId')
  @RequirePermission('inventory.manage')
  @ApiOperation({ summary: 'Change or switch off a pack' })
  @ApiResponse(
    CONFLICT(
      '`PACK_IN_USE`: the pack was used to record stock, so what it holds cannot change.',
    ),
  )
  updatePack(
    @CurrentAuth() auth: AuthContext,
    @Param('packId', { schema: packUnitIdSchema }) packId: string,
    @Body({ schema: updatePackUnitSchema }) body: UpdatePackUnitInput,
  ) {
    return this.catalog.updatePack(auth, packId, body);
  }

  // --- Wastage reasons ------------------------------------------------------

  @Get('wastage-reasons')
  @RequirePermission(...LOOK_UP)
  @ApiOperation({ summary: 'List wastage reasons' })
  reasons(@CurrentAuth() auth: AuthContext) {
    return this.catalog.reasons(auth);
  }

  @Post('wastage-reasons')
  @RequirePermission('inventory.manage')
  @ApiOperation({ summary: 'Add a wastage reason' })
  createReason(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createReasonSchema }) body: CreateReasonInput,
  ) {
    return this.catalog.createReason(auth, body);
  }

  @Patch('wastage-reasons/:reasonId')
  @RequirePermission('inventory.manage')
  @ApiOperation({ summary: 'Rename or switch off a wastage reason' })
  updateReason(
    @CurrentAuth() auth: AuthContext,
    @Param('reasonId', { schema: reasonIdSchema }) reasonId: string,
    @Body({ schema: updateReasonSchema }) body: UpdateReasonInput,
  ) {
    return this.catalog.updateReason(auth, reasonId, body);
  }

  // --- Documents by id ------------------------------------------------------

  @Get('purchases/:purchaseId')
  @RequirePermission('inventory.view')
  @ApiOperation({ summary: 'One purchase with its lines' })
  @ApiResponse(MISSING)
  purchase(
    @CurrentAuth() auth: AuthContext,
    @Param('purchaseId', { schema: purchaseIdSchema }) purchaseId: string,
  ) {
    return this.documents.purchase(auth, purchaseId);
  }

  @Post('purchases/:purchaseId/cancel')
  @HttpCode(200)
  @RequirePermission('inventory.adjust')
  @ApiOperation({
    summary: 'Cancel a purchase',
    description:
      'A saved purchase is never edited. Cancelling takes its stock back out with reversing movements.',
  })
  @ApiResponse(
    CONFLICT(
      '`PURCHASE_USED`: part of the stock was already used. `PURCHASE_CANCELLED`: already cancelled.',
    ),
  )
  cancelPurchase(
    @CurrentAuth() auth: AuthContext,
    @Param('purchaseId', { schema: purchaseIdSchema }) purchaseId: string,
    @Body({ schema: reasonSchema }) body: ReasonInput,
  ) {
    return this.documents.cancelPurchase(auth, purchaseId, body.reason);
  }

  @Post('wastage/:entryId/reverse')
  @HttpCode(200)
  @RequirePermission('inventory.adjust')
  @ApiOperation({
    summary: 'Take a wastage entry back',
    description:
      'The stock returns with a reversing movement. The entry and its reversal both stay on record.',
  })
  reverseWastage(
    @CurrentAuth() auth: AuthContext,
    @Param('entryId', { schema: entryIdSchema }) entryId: string,
    @Body({ schema: reasonSchema }) body: ReasonInput,
  ) {
    return this.documents.reverseWastage(auth, entryId, body.reason);
  }

  @Post('batches/:batchId/write-off')
  @HttpCode(200)
  @RequirePermission('inventory.wastage')
  @ApiOperation({
    summary: 'Write off an expired batch',
    description:
      'Records everything left in the batch as wastage with the reason "Expired".',
  })
  @ApiResponse(CONFLICT('`BATCH_NOT_EXPIRED` or `BATCH_EMPTY`.'))
  writeOff(
    @CurrentAuth() auth: AuthContext,
    @Param('batchId', { schema: batchIdSchema }) batchId: string,
    @Body({ schema: writeOffSchema }) body: WriteOffInput,
  ) {
    return this.documents.writeOffBatch(auth, batchId, body.note ?? null);
  }

  // --- Stock counts ---------------------------------------------------------

  @Get('counts/:countId')
  @RequirePermission('inventory.view', 'inventory.manage')
  @ApiOperation({
    summary: 'One stock count with its lines',
    description:
      'System quantities and differences are included only after the count is submitted and only for people who may approve counts; everyone sees them once the count is approved.',
  })
  count(
    @CurrentAuth() auth: AuthContext,
    @Param('countId', { schema: countIdSchema }) countId: string,
  ) {
    return this.counts.get(auth, countId);
  }

  @Put('counts/:countId/lines')
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Save counted quantities',
    description:
      'Can be called as often as needed while counting. Changes no stock.',
  })
  saveCountLines(
    @CurrentAuth() auth: AuthContext,
    @Param('countId', { schema: countIdSchema }) countId: string,
    @Body({ schema: countLinesSchema }) body: CountLinesInput,
  ) {
    return this.counts.saveLines(auth, countId, body);
  }

  @Post('counts/:countId/submit')
  @HttpCode(200)
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Submit a stock count',
    description:
      'Closes the count for changes and records the system quantity of each item at this moment.',
  })
  submitCount(
    @CurrentAuth() auth: AuthContext,
    @Param('countId', { schema: countIdSchema }) countId: string,
  ) {
    return this.counts.submit(auth, countId);
  }

  @Post('counts/:countId/approve')
  @HttpCode(200)
  @RequirePermission('inventory.reconcile')
  @ApiOperation({
    summary: 'Approve a stock count',
    description:
      'Posts one movement for each item whose count differs from the system quantity at submission.',
  })
  @ApiResponse(CONFLICT('`COUNT_STATUS`: not submitted, or already approved.'))
  approveCount(
    @CurrentAuth() auth: AuthContext,
    @Param('countId', { schema: countIdSchema }) countId: string,
    @Body({ schema: decisionSchema }) body: DecisionInput,
  ) {
    return this.counts.approve(auth, countId, body.comment ?? null);
  }

  @Post('counts/:countId/reject')
  @HttpCode(200)
  @RequirePermission('inventory.reconcile')
  @ApiOperation({ summary: 'Reject a stock count; no stock changes' })
  rejectCount(
    @CurrentAuth() auth: AuthContext,
    @Param('countId', { schema: countIdSchema }) countId: string,
    @Body({ schema: rejectSchema }) body: { comment: string },
  ) {
    return this.counts.reject(auth, countId, body.comment);
  }

  @Post('counts/:countId/recount')
  @HttpCode(200)
  @RequirePermission('inventory.manage')
  @ApiOperation({ summary: 'Open a rejected count to count again' })
  recount(
    @CurrentAuth() auth: AuthContext,
    @Param('countId', { schema: countIdSchema }) countId: string,
  ) {
    return this.counts.recount(auth, countId);
  }

  @Delete('counts/:countId')
  @HttpCode(204)
  @RequirePermission('inventory.manage')
  @ApiOperation({ summary: 'Discard a count that was not submitted' })
  discardCount(
    @CurrentAuth() auth: AuthContext,
    @Param('countId', { schema: countIdSchema }) countId: string,
  ) {
    return this.counts.discard(auth, countId);
  }

  // --- Transfers ------------------------------------------------------------

  @Get('transfers')
  @RequirePermission('inventory.view')
  @ApiOperation({
    summary: 'List transfers between outlets',
    description:
      'Transfers sent from or to the outlets the person works at. `outletId` with `direction` narrows it to what one outlet sent (`out`) or is to receive (`in`).',
  })
  listTransfers(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: transfersQuery }) query: TransfersQuery,
  ) {
    return this.transfers.list(auth, query);
  }

  @Post('transfers')
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Start a transfer',
    description:
      'Saved as a draft, which changes no stock. With `dispatch: true` it is sent at once.',
  })
  @ApiResponse(
    CONFLICT('`INSUFFICIENT_STOCK`: the sending outlet does not hold enough.'),
  )
  createTransfer(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createTransferSchema }) body: CreateTransferInput,
  ) {
    return this.transfers.create(auth, body);
  }

  @Get('transfers/:transferId')
  @RequirePermission('inventory.view')
  @ApiOperation({ summary: 'One transfer with its lines' })
  transfer(
    @CurrentAuth() auth: AuthContext,
    @Param('transferId', { schema: transferIdSchema }) transferId: string,
  ) {
    return this.transfers.get(auth, transferId);
  }

  @Put('transfers/:transferId')
  @RequirePermission('inventory.manage')
  @ApiOperation({ summary: 'Change a draft transfer' })
  updateTransfer(
    @CurrentAuth() auth: AuthContext,
    @Param('transferId', { schema: transferIdSchema }) transferId: string,
    @Body({ schema: updateTransferSchema }) body: UpdateTransferInput,
  ) {
    return this.transfers.update(auth, transferId, body);
  }

  @Post('transfers/:transferId/dispatch')
  @HttpCode(200)
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Send a transfer',
    description:
      'Takes the stock out of the sending outlet. Needs access to that outlet.',
  })
  dispatchTransfer(
    @CurrentAuth() auth: AuthContext,
    @Param('transferId', { schema: transferIdSchema }) transferId: string,
  ) {
    return this.transfers.dispatch(auth, transferId);
  }

  @Post('transfers/:transferId/receive')
  @HttpCode(200)
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Receive a transfer',
    description:
      'Adds the stock to the receiving outlet. Needs access to that outlet. Anything that did not arrive is written off there as wastage with the reason "Short received in transfer".',
  })
  receiveTransfer(
    @CurrentAuth() auth: AuthContext,
    @Param('transferId', { schema: transferIdSchema }) transferId: string,
    @Body({ schema: receiveTransferSchema }) body: ReceiveTransferInput,
  ) {
    return this.transfers.receive(auth, transferId, body);
  }

  @Post('transfers/:transferId/cancel')
  @HttpCode(200)
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Cancel a transfer',
    description:
      'A draft is dropped. A transfer that was sent and not yet received goes back into the stock of the sending outlet.',
  })
  cancelTransfer(
    @CurrentAuth() auth: AuthContext,
    @Param('transferId', { schema: transferIdSchema }) transferId: string,
    @Body({ schema: reasonSchema }) body: ReasonInput,
  ) {
    return this.transfers.cancel(auth, transferId, body.reason);
  }

  // --- Valuation and reports ------------------------------------------------

  @Get('valuation')
  @RequirePermission('inventory.costs')
  @ApiOperation({
    summary: 'Value of the stock in hand',
    description:
      'At weighted average cost, without GST. Without `outletId`, every outlet the person works at. With `date`, the value at the end of that day.',
  })
  valuation(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: valuationQuery }) query: ValuationQuery,
  ) {
    return this.stock.valuation(auth, query);
  }

  @Get('reports/stock-summary')
  @RequirePermission('inventory.view')
  @ApiOperation({
    summary: 'Stock summary report',
    description:
      'Opening, in, out and closing for each item over a period. Value columns are `null` for people who may not see costs.',
  })
  stockSummary(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: reportQuery }) query: ReportQuery,
  ) {
    return this.stock.stockSummary(auth, query);
  }

  @Get('reports/movements')
  @RequirePermission('inventory.view')
  @ApiOperation({ summary: 'Movement report, by type and item' })
  movementReport(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: reportQuery }) query: ReportQuery,
  ) {
    return this.stock.movementSummary(auth, query);
  }

  @Get('reports/wastage')
  @RequirePermission('inventory.view')
  @ApiOperation({ summary: 'Wastage report, by reason and item' })
  wastageReport(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: reportQuery }) query: ReportQuery,
  ) {
    return this.stock.wastageSummary(auth, query);
  }

  @Get('reports/variance')
  @RequirePermission('inventory.view')
  @ApiOperation({ summary: 'Differences found by approved stock counts' })
  varianceReport(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: reportQuery }) query: ReportQuery,
  ) {
    return this.stock.varianceReport(auth, query);
  }
}

@ApiTags('Inventory')
@Controller('outlets/:outletId/inventory')
@RequireFeature('inventory')
export class OutletInventoryController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly counts: CountsService,
    private readonly stock: StockService,
  ) {}

  @Get('stock')
  @RequirePermission('inventory.view')
  @ApiOperation({
    summary: 'Stock in hand at an outlet',
    description:
      'Every active item with its quantity, which always equals the sum of its stock movements at the outlet. There is no way to set a quantity directly.',
  })
  @ApiResponse(FORBIDDEN)
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: stockQuery }) query: StockQuery,
  ) {
    return this.stock.stock(auth, outletId, query);
  }

  @Get('stock/:itemId')
  @RequirePermission('inventory.view')
  @ApiOperation({ summary: 'One item at an outlet, with its batches' })
  detail(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Param('itemId', { schema: itemIdSchema }) itemId: string,
  ) {
    return this.stock.detail(auth, outletId, itemId);
  }

  @Get('movements')
  @RequirePermission('inventory.view')
  @ApiOperation({
    summary: 'Stock movements',
    description: 'The ledger, newest first. Movements are never changed.',
  })
  movements(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: movementsQuery }) query: MovementsQuery,
  ) {
    return this.stock.movements(auth, outletId, query);
  }

  @Put('levels')
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Set minimum stock levels',
    description: 'For many items at once. `minLevel: null` clears a level.',
  })
  setLevels(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: setLevelsSchema }) body: SetLevelsInput,
  ) {
    return this.stock.setLevels(auth, outletId, body);
  }

  @Get('alerts')
  @RequirePermission('inventory.view')
  @ApiOperation({
    summary: 'What needs attention',
    description:
      'Items at or below their minimum level, and how many batches have expired or expire soon.',
  })
  alerts(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ) {
    return this.stock.alerts(auth, outletId);
  }

  @Get('batches')
  @RequirePermission('inventory.view', 'inventory.wastage')
  @ApiOperation({
    summary: 'Batches in stock',
    description:
      'Soonest expiry first. `state=expiring` or `state=expired` for the expiry lists.',
  })
  batches(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: batchesQuery }) query: BatchesQuery,
  ) {
    return this.stock.batches(auth, outletId, query);
  }

  // --- Opening stock --------------------------------------------------------

  @Get('opening')
  @RequirePermission('inventory.view', 'inventory.manage')
  @ApiOperation({ summary: 'Opening stock of an outlet' })
  opening(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ) {
    return this.documents.opening(auth, outletId);
  }

  @Post('opening')
  @HttpCode(200)
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Enter opening stock',
    description:
      'For many items at once, by item id or item code. Rows that cannot be saved (unknown item, bad quantity, already entered) are returned in `errors` and the rest are saved.',
  })
  @ApiResponse(CONFLICT('`OPENING_FINALISED`: opening stock is locked.'))
  saveOpening(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: openingSchema }) body: OpeningInput,
  ) {
    return this.documents.saveOpening(auth, outletId, body);
  }

  @Delete('opening/:itemId')
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Remove the opening stock of an item',
    description: 'Only before opening stock is finalised.',
  })
  removeOpening(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Param('itemId', { schema: itemIdSchema }) itemId: string,
  ) {
    return this.documents.removeOpening(auth, outletId, itemId);
  }

  @Post('opening/finalise')
  @HttpCode(200)
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Finalise opening stock',
    description:
      'Locks it. Afterwards a quantity is corrected with a stock adjustment.',
  })
  finaliseOpening(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ) {
    return this.documents.finaliseOpening(auth, outletId);
  }

  // --- Purchases ------------------------------------------------------------

  @Get('purchases')
  @RequirePermission('inventory.view')
  @ApiOperation({ summary: 'List purchases' })
  purchases(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: purchasesQuery }) query: PurchasesQuery,
  ) {
    return this.documents.purchases(auth, outletId, query);
  }

  @Post('purchases')
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Record a purchase',
    description:
      'Goods bought without a purchase order. Adds the stock and records the price paid. Prices are before GST; stock is valued without GST.',
  })
  createPurchase(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: createPurchaseSchema }) body: CreatePurchaseInput,
  ) {
    return this.documents.createPurchase(auth, outletId, body);
  }

  // --- Wastage and adjustments ---------------------------------------------

  @Get('wastage')
  @RequirePermission('inventory.view', 'inventory.wastage')
  @ApiOperation({ summary: 'List wastage entries' })
  wastage(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: entriesQuery }) query: EntriesQuery,
  ) {
    return this.documents.entries(auth, outletId, 'wastage', query);
  }

  @Post('wastage')
  @RequirePermission('inventory.wastage')
  @ApiOperation({ summary: 'Record wastage' })
  @ApiResponse(CONFLICT('`INSUFFICIENT_STOCK`: more than the outlet holds.'))
  createWastage(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: createWastageSchema }) body: CreateWastageInput,
  ) {
    return this.documents.createWastage(auth, outletId, body);
  }

  @Get('adjustments')
  @RequirePermission('inventory.view')
  @ApiOperation({ summary: 'List stock adjustments' })
  adjustments(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: entriesQuery }) query: EntriesQuery,
  ) {
    return this.documents.entries(auth, outletId, 'adjustment', query);
  }

  @Post('adjustments')
  @RequirePermission('inventory.adjust')
  @ApiOperation({
    summary: 'Correct stock by hand',
    description:
      'Adds or removes a quantity with a reason and a note. The audit log records the quantity before and after.',
  })
  createAdjustment(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: createAdjustmentSchema }) body: CreateAdjustmentInput,
  ) {
    return this.documents.createAdjustment(auth, outletId, body);
  }

  // --- Stock counts ---------------------------------------------------------

  @Get('counts')
  @RequirePermission('inventory.view', 'inventory.manage')
  @ApiOperation({ summary: 'List stock counts' })
  listCounts(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Query({ schema: countsQuery }) query: PageQuery,
  ) {
    return this.counts.list(auth, outletId, query);
  }

  @Post('counts')
  @RequirePermission('inventory.manage')
  @ApiOperation({
    summary: 'Start a stock count',
    description:
      'For every active item, or the items of one category. One count can be open at an outlet at a time.',
  })
  @ApiResponse(CONFLICT('`COUNT_OPEN`: another count is still open.'))
  startCount(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
    @Body({ schema: createCountSchema }) body: CreateCountInput,
  ) {
    return this.counts.start(auth, outletId, body);
  }
}
