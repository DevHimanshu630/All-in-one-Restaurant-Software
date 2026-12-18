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

const servedTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, {
  error: 'Use a 24-hour time such as 07:30.',
});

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
  /** Hours the item is served, `HH:MM` outlet time. Both empty means all day. */
  availableFrom: z.preprocess(blankToNull, servedTime.nullable()),
  availableTo: z.preprocess(blankToNull, servedTime.nullable()),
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
  availableFrom: itemShape.availableFrom.optional(),
  availableTo: itemShape.availableTo.optional(),
  /**
   * The outlets that sell the item. Left out, every outlet sells it; given,
   * it is switched off at all the others.
   */
  outletIds: z
    .array(id('outlet'))
    .min(1, { error: 'Choose at least one outlet.' })
    .max(200)
    .optional(),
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

export const itemImageSchema = z.object({
  /** Up to 1200 px on its longer side. */
  url: z.string(),
  /** A 320 px square. */
  thumbUrl: z.string(),
});
export type ItemImage = z.infer<typeof itemImageSchema>;

// --- Variants ----------------------------------------------------------------

export const variantSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  pricePaise: z.number().int(),
  isDefault: z.boolean(),
  status,
});
export type Variant = z.infer<typeof variantSchema>;

const variantInput = z.object({
  /** Leave out for a new variant. */
  id: id('variant').optional(),
  name: z
    .string()
    .trim()
    .min(1, { error: 'Enter a name, for example Half.' })
    .max(40),
  pricePaise,
  isDefault: z.boolean().optional(),
  status: status.optional(),
});

/** The whole list of an item's variants, in order. An empty list removes them. */
export const setVariantsSchema = z.object({
  variants: z
    .array(variantInput)
    .max(12, { error: 'Use at most 12 variants.' })
    .superRefine((variants, ctx) => {
      const seen = new Set<string>();
      variants.forEach((variant, index) => {
        const key = variant.name.toLowerCase();
        if (seen.has(key)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'name'],
            message: 'Two variants have this name.',
          });
        }
        seen.add(key);
      });
      if (variants.filter((v) => v.isDefault).length > 1) {
        ctx.addIssue({
          code: 'custom',
          message: 'Choose one default variant.',
        });
      }
    }),
});
export type SetVariantsInput = z.infer<typeof setVariantsSchema>;

// --- Add-ons (modifier groups) -----------------------------------------------

export const modifierOptionSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  pricePaise: z.number().int(),
  foodType: foodType.nullable(),
  status,
});

export const modifierGroupSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** 1 or more makes a choice compulsory. */
  minSelect: z.number().int(),
  maxSelect: z.number().int(),
  status,
  options: z.array(modifierOptionSchema),
  /** Items this group is offered with. */
  usedBy: z.number().int(),
});
export type ModifierGroup = z.infer<typeof modifierGroupSchema>;

const optionInput = z.object({
  id: id('option').optional(),
  name: z
    .string()
    .trim()
    .min(1, { error: 'Enter a name, for example Extra cheese.' })
    .max(60),
  pricePaise,
  foodType: z.preprocess(blankToNull, foodType.nullable()).optional(),
  status: status.optional(),
});

export const saveModifierGroupSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, { error: "Enter the group's name." })
      .max(60),
    minSelect: z
      .number({ error: 'Enter a number.' })
      .int()
      .min(0, { error: 'Enter 0 or more.' })
      .max(20),
    maxSelect: z
      .number({ error: 'Enter a number.' })
      .int()
      .min(1, { error: 'Enter 1 or more.' })
      .max(20),
    status: status.optional(),
    options: z
      .array(optionInput)
      .min(1, { error: 'Add at least one option.' })
      .max(40, { error: 'Use at most 40 options.' }),
  })
  .superRefine((group, ctx) => {
    if (group.minSelect > group.maxSelect) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxSelect'],
        message: 'The most a guest can choose cannot be less than the least.',
      });
    }
    const usable = group.options.filter((o) => o.status !== 'inactive').length;
    if (group.minSelect > usable) {
      ctx.addIssue({
        code: 'custom',
        path: ['minSelect'],
        message: 'There are not enough options to choose this many.',
      });
    }
    const seen = new Set<string>();
    group.options.forEach((option, index) => {
      const key = option.name.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['options', index, 'name'],
          message: 'Two options have this name.',
        });
      }
      seen.add(key);
    });
  });
export type SaveModifierGroupInput = z.infer<typeof saveModifierGroupSchema>;

export const setItemGroupsSchema = z.object({
  /** The groups offered with the item, in order. */
  groupIds: z
    .array(id('add-on group'))
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length, {
      error: 'A group appears twice.',
    }),
});
export type SetItemGroupsInput = z.infer<typeof setItemGroupsSchema>;

// --- Prices by outlet --------------------------------------------------------

export const CHANNELS = ['dine_in', 'takeaway', 'delivery'] as const;
export const channelSchema = z.enum(CHANNELS, {
  error: 'Choose dine-in, takeaway or delivery.',
});

export const setOutletPricesSchema = z.object({
  prices: z
    .array(
      z.object({
        /** Empty for an item without variants. */
        variantId: id('variant').nullable().optional(),
        /** Empty for the outlet's price on every channel. */
        channel: channelSchema.nullable().optional(),
        /** `null` removes the outlet's own price, so the menu price applies. */
        pricePaise: pricePaise.nullable(),
      }),
    )
    .max(60),
});
export type SetOutletPricesInput = z.infer<typeof setOutletPricesSchema>;

export const itemPricesSchema = z.object({
  itemId: z.uuid(),
  name: z.string(),
  /** The menu price, used where an outlet has none of its own. */
  pricePaise: z.number().int(),
  variants: z.array(
    z.object({ id: z.uuid(), name: z.string(), pricePaise: z.number().int() }),
  ),
  /** The outlets the caller may work with. */
  outlets: z.array(
    z.object({
      outletId: z.uuid(),
      outletName: z.string(),
      prices: z.array(
        z.object({
          variantId: z.uuid().nullable(),
          channel: channelSchema.nullable(),
          pricePaise: z.number().int(),
        }),
      ),
    }),
  ),
});
export type ItemPrices = z.infer<typeof itemPricesSchema>;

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
  availableFrom: z.string().nullable(),
  availableTo: z.string().nullable(),
  /** The item's photo in two sizes, or null when it has none. */
  image: itemImageSchema.nullable(),
  position: z.number().int(),
  status,
  archived: z.boolean(),
  /** False when the item or its category is inactive or archived. */
  sellable: z.boolean(),
  /**
   * Sizes such as Half and Full, in order. When there is at least one active
   * variant the guest chooses one and pays its price; `pricePaise` then
   * repeats the default variant's price.
   */
  variants: z.array(variantSchema),
  /** The add-on groups offered with this item, in order. */
  modifierGroupIds: z.array(z.uuid()),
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
  availableFrom: null,
  availableTo: null,
  image: null,
  position: 1,
  status: 'active',
  archived: false,
  sellable: true,
  variants: [],
  modifierGroupIds: [],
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

// --- What one outlet sells -----------------------------------------------------

const channelOrAll = z.preprocess(
  (value) => (value === '' || value === 'all' ? null : value),
  channelSchema.nullable(),
);

export const outletMenuQuery = z.object({
  /** The order channel; left out for what the outlet sells on any channel. */
  channel: channelOrAll.optional(),
});
export type OutletMenuQuery = z.infer<typeof outletMenuQuery>;

const switchList = z
  .array(z.object({ id: id('menu'), on: z.boolean() }))
  .max(1000);

export const setSwitchesSchema = z.object({
  /** Empty for the whole outlet; a channel to change that channel's menu only. */
  channel: channelSchema.nullable().optional(),
  categories: switchList.optional(),
  items: switchList.optional(),
});
export type SetSwitchesInput = z.infer<typeof setSwitchesSchema>;

export const copyMenuSchema = z.object({ fromOutletId: id('outlet') });
export type CopyMenuInput = z.infer<typeof copyMenuSchema>;

export const copyChannelSchema = z
  .object({
    /** `null` copies what the outlet sells on any channel. */
    from: channelSchema.nullable(),
    to: channelSchema,
  })
  .refine((v) => v.from !== v.to, {
    path: ['to'],
    error: 'Choose two different order types.',
  });
export type CopyChannelInput = z.infer<typeof copyChannelSchema>;

export const setAvailabilitySchema = z.object({
  available: z.boolean(),
  /** For `available: false`: `end_of_day` brings the item back by itself. */
  until: z.enum(['end_of_day']).nullable().optional(),
});
export type SetAvailabilityInput = z.infer<typeof setAvailabilitySchema>;

const unavailableSchema = z.object({
  /** When it comes back by itself; `null` means until someone says so. */
  until: z.iso.datetime().nullable(),
});

export const outletMenuSetupSchema = z.object({
  outletId: z.uuid(),
  outletName: z.string(),
  /** The order types this outlet offers. */
  orderTypes: z.array(channelSchema),
  channel: channelSchema.nullable(),
  categories: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      on: z.boolean(),
      /** For a channel: true when the whole outlet does not sell it. */
      offForOutlet: z.boolean(),
    }),
  ),
  items: z.array(
    z.object({
      id: z.uuid(),
      categoryId: z.uuid(),
      name: z.string(),
      code: z.string().nullable(),
      foodType,
      on: z.boolean(),
      offForOutlet: z.boolean(),
      /** What a guest pays here on this channel. */
      pricePaise: z.number().int(),
      /** The price set at exactly this level, if any. */
      ownPricePaise: z.number().int().nullable(),
      variants: z.array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          pricePaise: z.number().int(),
          ownPricePaise: z.number().int().nullable(),
        }),
      ),
      unavailable: unavailableSchema.nullable(),
    }),
  ),
});
export type OutletMenuSetup = z.infer<typeof outletMenuSetupSchema>;

/** The menu a billing screen shows for one outlet and channel. */
export const outletMenuSchema = z.object({
  outletId: z.uuid(),
  channel: channelSchema.nullable(),
  categories: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      description: z.string().nullable(),
      items: z.array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          code: z.string().nullable(),
          description: z.string().nullable(),
          foodType,
          image: itemImageSchema.nullable(),
          pricePaise: z.number().int(),
          tax: appliedTaxSchema,
          hsnCode: z.string().nullable(),
          variants: z.array(
            z.object({
              id: z.uuid(),
              name: z.string(),
              pricePaise: z.number().int(),
              isDefault: z.boolean(),
            }),
          ),
          modifierGroups: z.array(
            z.object({
              id: z.uuid(),
              name: z.string(),
              minSelect: z.number().int(),
              maxSelect: z.number().int(),
              options: z.array(
                z.object({
                  id: z.uuid(),
                  name: z.string(),
                  pricePaise: z.number().int(),
                  foodType: foodType.nullable(),
                }),
              ),
            }),
          ),
          /** False when it has run out or is not served at this hour. */
          available: z.boolean(),
          unavailableReason: z.enum(['sold_out', 'not_served_now']).nullable(),
          availableAgainAt: z.iso.datetime().nullable(),
        }),
      ),
    }),
  ),
});
export type OutletMenu = z.infer<typeof outletMenuSchema>;
