import { z } from 'zod';
import { paginationQuery } from '../common/pagination.js';

const blankToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;

const id = (what: string) => z.uuid({ error: `Invalid ${what} id.` });
export const menuIdSchema = id('menu');

const status = z.enum(['active', 'inactive'], { error: 'Choose a status.' });

// --- GST rates ---------------------------------------------------------------

/** A rate in hundredths of a percent: 5% is 500, 2.5% is 250. */
const rateBps = z
  .number({ error: 'Enter a rate.' })
  .int({ error: 'Use at most two decimal places.' })
  .min(0, { error: 'Enter 0 or more.' })
  .max(10000, { error: 'Enter 100% or less.' });

const taxName = z
  .string()
  .trim()
  .min(2, { error: 'Enter a name, for example GST 5%.' })
  .max(40);

export const createTaxRateSchema = z.object({
  name: taxName,
  rateBps,
  isDefault: z.boolean().optional(),
});
export type CreateTaxRateInput = z.infer<typeof createTaxRateSchema>;

export const updateTaxRateSchema = z
  .object({ name: taxName, rateBps, isDefault: z.literal(true), status })
  .partial();
export type UpdateTaxRateInput = z.infer<typeof updateTaxRateSchema>;

export const taxRateSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  rateBps: z.number().int(),
  /** The two equal halves a bill shows. */
  cgstBps: z.number(),
  sgstBps: z.number(),
  isDefault: z.boolean(),
  status,
  /** Categories and items that name this rate. */
  usedBy: z.number().int(),
});
export type TaxRate = z.infer<typeof taxRateSchema>;

export const TAX_RATE_EXAMPLE: TaxRate = {
  id: '5b1d6f0e-8a3c-4f7b-9d2e-1c0a9b8e7f6d',
  name: 'GST 5%',
  rateBps: 500,
  cgstBps: 250,
  sgstBps: 250,
  isDefault: true,
  status: 'active',
  usedBy: 12,
};

/** The GST that applies to something, and where it comes from. */
export const appliedTaxSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  rateBps: z.number().int(),
  source: z.enum(['item', 'category', 'default']),
});
export type AppliedTax = z.infer<typeof appliedTaxSchema>;

// --- Categories --------------------------------------------------------------

const categoryShape = {
  name: z
    .string()
    .trim()
    .min(2, { error: "Enter the category's name." })
    .max(60),
  description: z.preprocess(blankToNull, z.string().trim().max(200).nullable()),
  /** The GST rate of its items that have none of their own. */
  taxRateId: z.preprocess(blankToNull, id('GST rate').nullable()),
  status,
};

export const createCategorySchema = z.object({
  name: categoryShape.name,
  description: categoryShape.description.optional(),
  taxRateId: categoryShape.taxRateId.optional(),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = z.object(categoryShape).partial();
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

export const reorderSchema = z.object({
  /** Every id in the new order, first to last. */
  ids: z
    .array(id('menu'))
    .min(1)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length, {
      error: 'An id appears twice.',
    }),
});
export type ReorderInput = z.infer<typeof reorderSchema>;

export const listCategoriesQuery = z.object({
  /** `true` lists the archived categories instead of the current ones. */
  archived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});
export type ListCategoriesQuery = z.infer<typeof listCategoriesQuery>;

export const categorySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  position: z.number().int(),
  taxRateId: z.uuid().nullable(),
  status,
  archived: z.boolean(),
  /** Items in it that are not archived. */
  itemCount: z.number().int(),
});
export type Category = z.infer<typeof categorySchema>;

export const CATEGORY_EXAMPLE: Category = {
  id: '0c9b8a7f-6e5d-4c3b-a291-807f6e5d4c3b',
  name: 'Main Course',
  description: 'Curries and gravies',
  position: 2,
  taxRateId: null,
  status: 'active',
  archived: false,
  itemCount: 14,
};

// --- Items -------------------------------------------------------------------

export const FOOD_TYPES = ['veg', 'non_veg', 'egg'] as const;
const foodType = z.enum(FOOD_TYPES, {
  error: 'Choose veg, non-veg or egg.',
});

/** A price in whole paise. ₹249 is 24900. */
export const pricePaise = z
  .number({ error: 'Enter a price.' })
  .int({ error: 'Use at most two decimal places.' })
  .min(0, { error: 'A price cannot be negative.' })
  .max(100_000_000, { error: 'Enter ₹10,00,000 or less.' });

const itemShape = {
  name: z.string().trim().min(2, { error: "Enter the item's name." }).max(80),
  categoryId: id('category'),
  /** Typed on the billing screen to find the item fast. */
  code: z.preprocess(
    blankToNull,
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{1,10}$/, {
        error: 'Use 1 to 10 letters or digits, with no spaces.',
      })
      .nullable(),
  ),
  description: z.preprocess(blankToNull, z.string().trim().max(300).nullable()),
  foodType,
  pricePaise,
  /** Its own GST rate; empty means the category's or the default. */
  taxRateId: z.preprocess(blankToNull, id('GST rate').nullable()),
  hsnCode: z.preprocess(
    blankToNull,
    z
      .string()
      .trim()
      .regex(/^\d{4,8}$/, { error: 'An HSN/SAC code has 4 to 8 digits.' })
      .nullable(),
  ),
  status,
};

export const createItemSchema = z.object({
  name: itemShape.name,
  categoryId: itemShape.categoryId,
  foodType: itemShape.foodType,
  pricePaise: itemShape.pricePaise,
  code: itemShape.code.optional(),
  description: itemShape.description.optional(),
  taxRateId: itemShape.taxRateId.optional(),
  hsnCode: itemShape.hsnCode.optional(),
});
export type CreateItemInput = z.infer<typeof createItemSchema>;

export const updateItemSchema = z.object(itemShape).partial();
export type UpdateItemInput = z.infer<typeof updateItemSchema>;

export const listItemsQuery = paginationQuery(
  ['position', 'name', 'price', 'createdAt'],
  { field: 'position', direction: 'asc' },
).extend({
  categoryId: id('category').optional(),
  /** Matches the name or the short code. */
  q: z.string().trim().max(80).optional(),
  foodType: foodType.optional(),
  status: status.optional(),
  archived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});
export type ListItemsQuery = z.infer<typeof listItemsQuery>;

export const itemSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  categoryId: z.uuid(),
  categoryName: z.string(),
  code: z.string().nullable(),
  description: z.string().nullable(),
  foodType,
  pricePaise: z.number().int(),
  taxRateId: z.uuid().nullable(),
  /** The GST this item is billed with. */
  tax: appliedTaxSchema,
  hsnCode: z.string().nullable(),
  position: z.number().int(),
  status,
  archived: z.boolean(),
  /** False when the item or its category is inactive or archived. */
  sellable: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type Item = z.infer<typeof itemSchema>;

export const ITEM_EXAMPLE: Item = {
  id: '2f1e0d9c-8b7a-4f6e-9d5c-4b3a2f1e0d9c',
  name: 'Paneer Butter Masala',
  categoryId: CATEGORY_EXAMPLE.id,
  categoryName: 'Main Course',
  code: 'PBM',
  description: 'Cottage cheese in a tomato and butter gravy',
  foodType: 'veg',
  pricePaise: 24900,
  taxRateId: null,
  tax: {
    id: TAX_RATE_EXAMPLE.id,
    name: 'GST 5%',
    rateBps: 500,
    source: 'default',
  },
  hsnCode: '996331',
  position: 1,
  status: 'active',
  archived: false,
  sellable: true,
  createdAt: '2026-12-17T07:30:00.000Z',
};

const pageMeta = z.object({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});
export const itemListSchema = z.object({
  data: z.array(itemSchema),
  meta: pageMeta,
});
