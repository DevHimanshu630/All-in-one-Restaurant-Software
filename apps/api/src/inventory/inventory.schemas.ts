import { z } from 'zod';
import { blankToNull, gstinSchema } from '../common/india.js';
import { paginationQuery } from '../common/pagination.js';
import { dateSchema } from '../outlets/outlet-settings.schemas.js';

const id = (what: string) => z.uuid({ error: `Invalid ${what} id.` });
export const categoryIdSchema = id('category');
export const itemIdSchema = id('item');
export const packUnitIdSchema = id('pack');
export const reasonIdSchema = id('reason');
export const purchaseIdSchema = id('purchase');
export const entryIdSchema = id('entry');
export const countIdSchema = id('count');
export const transferIdSchema = id('transfer');
export const batchIdSchema = id('batch');

const flag = z
  .enum(['true', 'false'], { error: 'Use true or false.' })
  .transform((value) => value === 'true');
const text = (max: number, label = 'a value') =>
  z
    .string({ error: `Enter ${label}.` })
    .trim()
    .min(1, { error: `Enter ${label}.` })
    .max(max, { error: `Use at most ${max} characters.` });
const optionalText = (max: number) =>
  z.preprocess(
    blankToNull,
    z
      .string()
      .trim()
      .max(max, { error: `Use at most ${max} characters.` })
      .nullable()
      .optional(),
  );
const name = (max = 60) =>
  z
    .string({ error: 'Enter a name.' })
    .trim()
    .min(2, { error: 'Enter at least 2 characters.' })
    .max(max, { error: `Use at most ${max} characters.` });

const threePlaces = (value: number) =>
  Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6;
/** A quantity as people enter it: above zero, at most three decimals. */
export const quantitySchema = z
  .number({ error: 'Enter a quantity.' })
  .positive({ error: 'Enter a quantity above 0.' })
  .max(10_000_000, { error: 'This quantity is too large.' })
  .refine(threePlaces, { error: 'Use at most 3 decimal places.' });
const quantityOrZero = z
  .number({ error: 'Enter a quantity.' })
  .min(0, { error: 'Enter 0 or more.' })
  .max(10_000_000, { error: 'This quantity is too large.' })
  .refine(threePlaces, { error: 'Use at most 3 decimal places.' });
/** `kg`, `g`, `l`, `ml`, `pc`, or the id of one of the item's packs. */
const unit = z.string({ error: 'Choose a unit.' }).trim().min(1).max(40);
const paise = z
  .number({ error: 'Enter an amount.' })
  .int({ error: 'Enter the amount in paise.' })
  .min(0, { error: 'Enter 0 or more.' })
  .max(1_000_000_000, { error: 'This amount is too large.' });

// --- Categories -------------------------------------------------------------

export const createCategorySchema = z.object({
  name: name(40),
  parentId: categoryIdSchema.nullable().optional(),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export const updateCategorySchema = z
  .object({
    name: name(40),
    parentId: categoryIdSchema.nullable(),
    status: z.enum(['active', 'inactive']),
  })
  .partial();
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

export interface Category {
  id: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
  status: 'active' | 'inactive';
  itemCount: number;
}

// --- Items ------------------------------------------------------------------

export const ITEM_TYPES = [
  'raw',
  'semi_finished',
  'finished',
  'packaging',
  'other',
] as const;
export const BASE_UNITS = ['g', 'ml', 'pc'] as const;

const packFactor = z
  .number({ error: 'Enter how much one pack holds.' })
  .positive({ error: 'Enter a number above 0.' })
  .max(10_000_000, { error: 'This number is too large.' })
  .refine(threePlaces, { error: 'Use at most 3 decimal places.' });
export const packUnitSchema = z.object({
  name: name(30),
  /** How much one pack holds, in `unit` (the base unit when left out). */
  factor: packFactor,
  unit: unit.optional(),
});
export type PackUnitInput = z.infer<typeof packUnitSchema>;
export const updatePackUnitSchema = z
  .object({
    name: name(30),
    factor: packFactor,
    unit,
    status: z.enum(['active', 'inactive']),
  })
  .partial();
export type UpdatePackUnitInput = z.infer<typeof updatePackUnitSchema>;

const itemCode = z
  .string()
  .trim()
  .min(1, { error: 'Enter a code.' })
  .max(20, { error: 'Use at most 20 characters.' })
  .regex(/^[A-Za-z0-9._-]+$/, {
    error: 'Use letters, numbers, dot, dash or underscore.',
  });
export const createItemSchema = z.object({
  name: name(80),
  /** Left out, the next free code is given. */
  code: z.preprocess(blankToNull, itemCode.nullable().optional()),
  categoryId: categoryIdSchema,
  itemType: z.enum(ITEM_TYPES).default('raw'),
  baseUnit: z.enum(BASE_UNITS, { error: 'Choose how the item is measured.' }),
  /** A standard unit code, or the name of one of `packUnits`. */
  purchaseUnit: z.preprocess(blankToNull, unit.nullable().optional()),
  trackBatches: z.boolean().default(false),
  trackExpiry: z.boolean().default(false),
  packUnits: z.array(packUnitSchema).max(10).default([]),
});
export type CreateItemInput = z.infer<typeof createItemSchema>;
export const updateItemSchema = z
  .object({
    name: name(80),
    code: itemCode,
    categoryId: categoryIdSchema,
    itemType: z.enum(ITEM_TYPES),
    baseUnit: z.enum(BASE_UNITS),
    /** A standard unit code or a pack id. `null` for none. */
    purchaseUnit: unit.nullable(),
    trackBatches: z.boolean(),
    trackExpiry: z.boolean(),
    status: z.enum(['active', 'inactive']),
    /** Switch the item off although recipes in use still list it. */
    confirmRecipes: z.boolean(),
  })
  .partial();
export type UpdateItemInput = z.infer<typeof updateItemSchema>;

export const itemsQuery = paginationQuery(['name', 'code', 'createdAt'], {
  field: 'name',
  direction: 'asc',
}).extend({
  search: z.string().trim().max(80).optional(),
  categoryId: categoryIdSchema.optional(),
  status: z.enum(['active', 'inactive']).optional(),
});
export type ItemsQuery = z.infer<typeof itemsQuery>;

export interface PackUnit {
  id: string;
  name: string;
  /** Base units in one pack. */
  factor: number;
  status: 'active' | 'inactive';
  /** Used by a stock movement, so what it holds can no longer change. */
  used: boolean;
}
export interface UnitOption {
  /** What to send back as `unit`. */
  value: string;
  label: string;
  factor: number;
}
export interface Item {
  id: string;
  name: string;
  code: string;
  categoryId: string;
  categoryName: string;
  itemType: (typeof ITEM_TYPES)[number];
  baseUnit: (typeof BASE_UNITS)[number];
  purchaseUnit: UnitOption | null;
  trackBatches: boolean;
  trackExpiry: boolean;
  status: 'active' | 'inactive';
  packUnits: PackUnit[];
  /** Every unit a quantity of this item can be entered in. */
  units: UnitOption[];
  hasMovements: boolean;
}

// --- Wastage reasons --------------------------------------------------------

export const createReasonSchema = z.object({ name: name(40) });
export type CreateReasonInput = z.infer<typeof createReasonSchema>;
export const updateReasonSchema = z
  .object({ name: name(40), status: z.enum(['active', 'inactive']) })
  .partial();
export type UpdateReasonInput = z.infer<typeof updateReasonSchema>;
export interface WastageReason {
  id: string;
  name: string;
  status: 'active' | 'inactive';
  /** Used by the software itself; cannot be renamed or switched off. */
  builtIn: boolean;
}

// --- Stock ------------------------------------------------------------------

export const stockQuery = paginationQuery(['name', 'quantity', 'code'], {
  field: 'name',
  direction: 'asc',
}).extend({
  search: z.string().trim().max(80).optional(),
  categoryId: categoryIdSchema.optional(),
  /** Only items at or below their minimum level. */
  low: flag.optional(),
});
export type StockQuery = z.infer<typeof stockQuery>;

export const MOVEMENT_TYPES = [
  'opening',
  'purchase',
  'sale',
  'wastage',
  'adjustment',
  'transfer_out',
  'transfer_in',
  'production_in',
  'production_out',
  'count',
] as const;
const range = {
  from: dateSchema.optional(),
  to: dateSchema.optional(),
};
export const movementsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  itemId: itemIdSchema.optional(),
  type: z.enum(MOVEMENT_TYPES).optional(),
  ...range,
});
export type MovementsQuery = z.infer<typeof movementsQuery>;

export const setLevelsSchema = z.object({
  levels: z
    .array(
      z.object({
        itemId: itemIdSchema,
        /** `null` clears the level. In `unit`, or the base unit when left out. */
        minLevel: quantityOrZero.nullable(),
        reorderQuantity: quantityOrZero.nullable().optional(),
        unit: unit.optional(),
      }),
    )
    .min(1, { error: 'Nothing to save.' })
    .max(500),
});
export type SetLevelsInput = z.infer<typeof setLevelsSchema>;

export const batchesQuery = z.object({
  itemId: itemIdSchema.optional(),
  state: z.enum(['all', 'expiring', 'expired']).default('all'),
});
export type BatchesQuery = z.infer<typeof batchesQuery>;
export const writeOffSchema = z.object({ note: optionalText(200) });
export type WriteOffInput = z.infer<typeof writeOffSchema>;

// --- Opening stock ----------------------------------------------------------

const batchFields = {
  batchNumber: optionalText(40),
  expiryOn: z.preprocess(blankToNull, dateSchema.nullable().optional()),
  manufacturedOn: z.preprocess(blankToNull, dateSchema.nullable().optional()),
};
export const openingSchema = z.object({
  lines: z
    .array(
      z.object({
        itemId: itemIdSchema.optional(),
        /** For imports: the item's code instead of its id. */
        itemCode: z.string().trim().max(40).optional(),
        quantity: z.unknown(),
        unit: z.string().trim().max(40).optional(),
        /** Cost of one `unit`, in paise. */
        unitCostPaise: z.unknown().optional(),
        ...batchFields,
      }),
    )
    .min(1, { error: 'Nothing to save.' })
    .max(1000, { error: 'Save at most 1,000 rows at a time.' }),
});
export type OpeningInput = z.infer<typeof openingSchema>;
export const openingLineSchema = z.object({
  quantity: quantitySchema,
  unitCostPaise: paise.default(0),
});

// --- Purchases --------------------------------------------------------------

export const createPurchaseSchema = z.object({
  supplierName: optionalText(80),
  supplierId: z.uuid({ error: 'Invalid supplier id.' }).nullable().optional(),
  supplierGstin: z.preprocess(blankToNull, gstinSchema.nullable().optional()),
  billNumber: optionalText(40),
  billDate: dateSchema,
  note: optionalText(200),
  lines: z
    .array(
      z.object({
        itemId: itemIdSchema,
        quantity: quantitySchema,
        unit,
        /** Price of one `unit` before GST, in paise. */
        pricePaise: paise,
        gstRate: z
          .number({ error: 'Enter the GST rate.' })
          .min(0, { error: 'Enter 0 or more.' })
          .max(40, { error: 'Enter 40 or less.' })
          .default(0),
        ...batchFields,
      }),
    )
    .min(1, { error: 'Add at least one item.' })
    .max(200),
});
export type CreatePurchaseInput = z.infer<typeof createPurchaseSchema>;
export const purchasesQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(80).optional(),
  status: z.enum(['posted', 'cancelled']).optional(),
  ...range,
});
export type PurchasesQuery = z.infer<typeof purchasesQuery>;
export const reasonSchema = z.object({
  reason: z
    .string({ error: 'Enter a reason.' })
    .trim()
    .min(3, { error: 'Enter a reason.' })
    .max(200, { error: 'Use at most 200 characters.' }),
});
export type ReasonInput = z.infer<typeof reasonSchema>;

// --- Wastage and adjustments ------------------------------------------------

export const createWastageSchema = z.object({
  itemId: itemIdSchema,
  quantity: quantitySchema,
  unit,
  reasonId: z.uuid({ error: 'Choose a reason.' }),
  note: optionalText(200),
  batchId: batchIdSchema.nullable().optional(),
});
export type CreateWastageInput = z.infer<typeof createWastageSchema>;
export const createAdjustmentSchema = z.object({
  itemId: itemIdSchema,
  direction: z.enum(['add', 'remove'], { error: 'Choose add or remove.' }),
  quantity: quantitySchema,
  unit,
  reason: text(80, 'a reason'),
  note: text(200, 'a note'),
  batchId: batchIdSchema.nullable().optional(),
});
export type CreateAdjustmentInput = z.infer<typeof createAdjustmentSchema>;
export const entriesQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  itemId: itemIdSchema.optional(),
  reasonId: reasonIdSchema.optional(),
  userId: z.uuid().optional(),
  status: z.enum(['posted', 'reversed']).optional(),
  ...range,
});
export type EntriesQuery = z.infer<typeof entriesQuery>;

// --- Stock counts -----------------------------------------------------------

export const createCountSchema = z.object({
  /** Count only this category (and the categories under it). */
  categoryId: categoryIdSchema.nullable().optional(),
  note: optionalText(200),
});
export type CreateCountInput = z.infer<typeof createCountSchema>;
export const countLinesSchema = z.object({
  lines: z
    .array(
      z.object({
        itemId: itemIdSchema,
        /** `null` clears what was entered. */
        quantity: quantityOrZero.nullable(),
        unit: unit.optional(),
      }),
    )
    .min(1, { error: 'Nothing to save.' })
    .max(1000),
});
export type CountLinesInput = z.infer<typeof countLinesSchema>;
export const decisionSchema = z.object({ comment: optionalText(300) });
export type DecisionInput = z.infer<typeof decisionSchema>;
export const rejectSchema = z.object({
  comment: text(300, 'what should be counted again'),
});
export const countsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type PageQuery = z.infer<typeof countsQuery>;

// --- Transfers --------------------------------------------------------------

const transferLines = z
  .array(z.object({ itemId: itemIdSchema, quantity: quantitySchema, unit }))
  .min(1, { error: 'Add at least one item.' })
  .max(200)
  .refine(
    (lines) => new Set(lines.map((l) => l.itemId)).size === lines.length,
    { error: 'Each item can be on a transfer once.' },
  );
export const createTransferSchema = z
  .object({
    fromOutletId: z.uuid({ error: 'Choose the outlet that sends.' }),
    toOutletId: z.uuid({ error: 'Choose the outlet that receives.' }),
    note: optionalText(200),
    lines: transferLines,
    /** Send it now, without keeping it as a draft first. */
    dispatch: z.boolean().default(false),
  })
  .refine((value) => value.fromOutletId !== value.toOutletId, {
    path: ['toOutletId'],
    error: 'Choose a different outlet to send to.',
  });
export type CreateTransferInput = z.infer<typeof createTransferSchema>;
export const updateTransferSchema = z.object({
  note: optionalText(200),
  lines: transferLines,
});
export type UpdateTransferInput = z.infer<typeof updateTransferSchema>;
export const receiveTransferSchema = z.object({
  /** What arrived, in the unit the line was entered in. Lines left out arrived in full. */
  lines: z
    .array(z.object({ itemId: itemIdSchema, receivedQuantity: quantityOrZero }))
    .max(200)
    .default([]),
});
export type ReceiveTransferInput = z.infer<typeof receiveTransferSchema>;
export const transfersQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  outletId: z.uuid().optional(),
  direction: z.enum(['in', 'out']).optional(),
  status: z.enum(['draft', 'dispatched', 'received', 'cancelled']).optional(),
});
export type TransfersQuery = z.infer<typeof transfersQuery>;

// --- Valuation and reports --------------------------------------------------

export const valuationQuery = z.object({
  outletId: z.uuid().optional(),
  /** The value at the end of this day. Left out: now. */
  date: dateSchema.optional(),
  categoryId: categoryIdSchema.optional(),
});
export type ValuationQuery = z.infer<typeof valuationQuery>;
export const reportQuery = z
  .object({
    outletId: z.uuid().optional(),
    from: dateSchema,
    to: dateSchema,
    categoryId: categoryIdSchema.optional(),
    itemId: itemIdSchema.optional(),
  })
  .refine((value) => value.from <= value.to, {
    path: ['to'],
    error: 'The end date is before the start date.',
  });
export type ReportQuery = z.infer<typeof reportQuery>;
