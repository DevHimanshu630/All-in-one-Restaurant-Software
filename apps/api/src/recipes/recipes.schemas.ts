import { z } from 'zod';
import { blankToNull } from '../common/india.js';
import { paginationQuery } from '../common/pagination.js';
import { quantitySchema } from '../inventory/inventory.schemas.js';
import { dateSchema } from '../outlets/outlet-settings.schemas.js';

const id = (what: string) => z.uuid({ error: `Invalid ${what} id.` });
export const recipeIdSchema = id('recipe');
export const substituteIdSchema = id('substitute');
export const substitutionIdSchema = id('substitution');
export const productionIdSchema = id('production');
export const deductionIdSchema = id('deduction');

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
const unit = z.string({ error: 'Choose a unit.' }).trim().min(1).max(40);
const percent = (max: number) =>
  z
    .number({ error: 'Enter a percentage.' })
    .min(0, { error: 'Enter 0 or more.' })
    .max(max, { error: `Enter ${max} or less.` })
    .refine((value) => Number.isInteger(Math.round(value * 10000) / 100), {
      error: 'Use at most 2 decimal places.',
    });
const optionalId = (what: string) =>
  z.preprocess(blankToNull, id(what).nullable().optional());

export const recipeLineSchema = z.object({
  itemId: id('item'),
  quantity: quantitySchema,
  unit,
  /** Lost in peeling and trimming, as a share of what is taken from stock. */
  wastagePercent: percent(90).default(0),
  /** Written for the kitchen only: not costed and not deducted. */
  optional: z.boolean().default(false),
});

const recipeShape = {
  /**
   * For a size of a dish: this many times the recipe of the item itself,
   * with no ingredients of its own.
   */
  multiplier: z
    .number({ error: 'Enter how many times.' })
    .positive({ error: 'Enter a number above 0.' })
    .max(100, { error: 'Enter 100 or less.' })
    .refine((v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, {
      error: 'Use at most 3 decimal places.',
    })
    .nullable()
    .optional(),
  /** Portions the recipe makes, or how much of a preparation. */
  yieldQuantity: quantitySchema.default(1),
  /** For a preparation: the unit of the yield. */
  yieldUnit: z.preprocess(blankToNull, unit.nullable().optional()),
  /** Lost in cooking, as a share of the yield. */
  lossPercent: percent(90).default(0),
  /** A preparation not kept in stock: a sale takes its raw ingredients. */
  madeToOrder: z.boolean().default(false),
  note: optionalText(500),
  lines: z
    .array(recipeLineSchema)
    .max(100, { error: 'A recipe has at most 100 ingredients.' })
    .default([]),
};

export const saveRecipeSchema = z.object(recipeShape);
export type SaveRecipeInput = z.infer<typeof saveRecipeSchema>;

const targetShape = {
  kind: z.enum(['dish', 'addon', 'preparation'], {
    error: 'Choose what the recipe is for.',
  }),
  menuItemId: optionalId('menu item'),
  variantId: optionalId('size'),
  optionId: optionalId('add-on'),
  itemId: optionalId('item'),
};
export const createRecipeSchema = z.object({
  ...targetShape,
  ...recipeShape,
  /** Put the recipe in use at once instead of saving a draft. */
  activate: z.boolean().default(false),
});
export type CreateRecipeInput = z.infer<typeof createRecipeSchema>;
export const copyRecipeSchema = z.object(targetShape);
export type CopyRecipeInput = z.infer<typeof copyRecipeSchema>;

export const targetsQuery = z.object({
  kind: z.enum(['dish', 'addon', 'preparation']).default('dish'),
  /** The outlet whose prices the costs are worked out at. */
  outletId: id('outlet').optional(),
  search: z.string().trim().max(60).optional(),
});
export type TargetsQuery = z.infer<typeof targetsQuery>;
export const outletQuery = z.object({ outletId: id('outlet').optional() });
export type OutletQuery = z.infer<typeof outletQuery>;

// --- Substitutes ----------------------------------------------------------

export const createSubstituteSchema = z.object({
  itemId: id('item'),
  substituteItemId: id('item'),
  /** How much of the substitute is used for 1 of the item, in their base units. */
  ratio: z
    .number({ error: 'Enter a ratio.' })
    .positive({ error: 'Enter a ratio above 0.' })
    .max(10_000, { error: 'This ratio is too large.' }),
  priority: z.number().int().min(1).max(99).default(1),
});
export type CreateSubstituteInput = z.infer<typeof createSubstituteSchema>;
export const startSubstitutionSchema = z.object({
  substituteId: substituteIdSchema,
  /** When it switches itself off. Empty: until someone switches it off. */
  endsAt: z.preprocess(
    blankToNull,
    z.iso
      .datetime({ offset: true, error: 'Enter a date and time.' })
      .nullable()
      .optional(),
  ),
  note: optionalText(200),
});
export type StartSubstitutionInput = z.infer<typeof startSubstitutionSchema>;

// --- Production -------------------------------------------------------------

export const createProductionSchema = z.object({
  recipeId: recipeIdSchema,
  /** How many times the recipe was made. */
  batches: z
    .number({ error: 'Enter how many batches.' })
    .positive({ error: 'Enter a number above 0.' })
    .max(1000, { error: 'Enter 1,000 or less.' })
    .refine((v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, {
      error: 'Use at most 3 decimal places.',
    }),
  /** What came out, when it differs from what the recipe says. */
  quantity: quantitySchema.nullable().optional(),
  unit: z.preprocess(blankToNull, unit.nullable().optional()),
  batchNumber: optionalText(40),
  expiryOn: z.preprocess(blankToNull, dateSchema.nullable().optional()),
  note: optionalText(200),
});
export type CreateProductionInput = z.infer<typeof createProductionSchema>;
export const reasonSchema = z.object({
  reason: z
    .string({ error: 'Enter a reason.' })
    .trim()
    .min(3, { error: 'Enter a reason.' })
    .max(200, { error: 'Use at most 200 characters.' }),
});
export type ReasonInput = z.infer<typeof reasonSchema>;

export const pageQuery = paginationQuery(['createdAt'], {
  field: 'createdAt',
  direction: 'desc',
});
export type PageQuery = z.infer<typeof pageQuery>;

export const costChangesQuery = pageQuery.extend({
  aboveTarget: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type CostChangesQuery = z.infer<typeof costChangesQuery>;

export const deductionsQuery = pageQuery.extend({
  status: z.enum(['no_recipe', 'failed', 'pending']).optional(),
});
export type DeductionsQuery = z.infer<typeof deductionsQuery>;

export const profitabilityQuery = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});
export type ProfitabilityQuery = z.infer<typeof profitabilityQuery>;

export const consumptionQuery = z.object({
  fromCountId: id('count'),
  toCountId: id('count'),
  categoryId: id('category').optional(),
});
export type ConsumptionQuery = z.infer<typeof consumptionQuery>;
