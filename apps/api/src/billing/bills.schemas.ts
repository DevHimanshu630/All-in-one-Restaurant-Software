import { z } from 'zod';
import { gstinSchema } from '../common/india.js';
import { channelSchema } from '../menu/menu.schemas.js';

const blankToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;
const id = (what: string) => z.uuid({ error: `Invalid ${what} id.` });
export const billIdSchema = id('bill');
export const lineIdSchema = id('line');

const text = (max: number) =>
  z.preprocess(blankToNull, z.string().trim().max(max).nullable());
const reason = z.string().trim().min(3, { error: 'Enter a reason.' }).max(200);

export const BILL_STATUSES = [
  'draft',
  'finalised',
  'partially_paid',
  'paid',
  'cancelled',
] as const;
const status = z.enum(BILL_STATUSES);

/** `value`: hundredths of a percent for `percent` (1000 = 10%), paise for `amount`. */
export const discountSchema = z
  .object({
    type: z.enum(['percent', 'amount'], { error: 'Choose percent or amount.' }),
    value: z
      .number({ error: 'Enter the discount.' })
      .int({ error: 'Use at most two decimal places.' })
      .min(1, { error: 'Enter more than 0.' }),
    reason,
  })
  .refine((d) => d.type !== 'percent' || d.value <= 10000, {
    path: ['value'],
    error: 'A discount cannot be more than 100%.',
  });
export type DiscountInput = z.infer<typeof discountSchema>;

export const createBillSchema = z.object({
  orderType: channelSchema,
  tableLabel: text(20).optional(),
});
export type CreateBillInput = z.infer<typeof createBillSchema>;

export const updateBillSchema = z
  .object({
    orderType: channelSchema,
    /** A table number or name, until tables are managed. */
    tableLabel: text(20),
    customerName: text(80),
    customerPhone: z.preprocess(
      blankToNull,
      z
        .string()
        .trim()
        .regex(/^(\+91)?[6-9]\d{9}$/, {
          error: 'Enter a 10-digit mobile number.',
        })
        .nullable(),
    ),
    customerGstin: z.preprocess(blankToNull, gstinSchema.nullable()),
    notes: text(200),
  })
  .partial();
export type UpdateBillInput = z.infer<typeof updateBillSchema>;

export const addLineSchema = z.object({
  itemId: id('item'),
  /** Required for an item that comes in sizes. */
  variantId: id('variant').nullable().optional(),
  /** The add-ons chosen, by group. */
  modifiers: z
    .array(
      z.object({
        groupId: id('add-on group'),
        optionIds: z.array(id('option')).max(20),
      }),
    )
    .max(20)
    .optional(),
  quantity: z
    .number({ error: 'Enter a quantity.' })
    .int({ error: 'Enter a whole number.' })
    .min(1, { error: 'Enter 1 or more.' })
    .max(999, { error: 'Enter 999 or less.' })
    .optional(),
});
export type AddLineInput = z.infer<typeof addLineSchema>;

export const updateLineSchema = z.object({
  quantity: z
    .number({ error: 'Enter a quantity.' })
    .int({ error: 'Enter a whole number.' })
    .min(1, { error: 'Enter 1 or more. To take the item off, remove it.' })
    .max(999, { error: 'Enter 999 or less.' })
    .optional(),
  /** `null` removes the discount. */
  discount: discountSchema.nullable().optional(),
  /** Needed to reduce the quantity of a line already sent to the kitchen. */
  reason: reason.optional(),
});
export type UpdateLineInput = z.infer<typeof updateLineSchema>;

export const removeLineSchema = z.object({ reason: reason.optional() });
export type RemoveLineInput = z.infer<typeof removeLineSchema>;

export const serviceChargeSchema = z.object({
  /** False takes the service charge off this bill. */
  apply: z.boolean(),
  reason: reason.optional(),
});
export type ServiceChargeInput = z.infer<typeof serviceChargeSchema>;

export const cancelBillSchema = z.object({ reason });
export type CancelBillInput = z.infer<typeof cancelBillSchema>;

export const listBillsQuery = z.object({
  /** `open`: bills still being made or waiting for payment. */
  status: z.enum(['open']).default('open'),
});

const discountOut = z.object({
  type: z.enum(['percent', 'amount']),
  value: z.number().int(),
  reason: z.string().nullable(),
});

export const billLineSchema = z.object({
  id: z.uuid(),
  itemId: z.uuid(),
  variantId: z.uuid().nullable(),
  name: z.string(),
  variantName: z.string().nullable(),
  code: z.string().nullable(),
  foodType: z.enum(['veg', 'non_veg', 'egg']),
  modifiers: z.array(
    z.object({
      groupName: z.string(),
      name: z.string(),
      pricePaise: z.number().int(),
    }),
  ),
  unitPricePaise: z.number().int(),
  quantity: z.number().int(),
  taxRateBps: z.number().int(),
  discount: discountOut.nullable(),
  status: z.enum(['active', 'void']),
  voidReason: z.string().nullable(),
  /** True once the line has gone to the kitchen: it can then only be voided. */
  sentToKitchen: z.boolean(),
  grossPaise: z.number().int(),
  itemDiscountPaise: z.number().int(),
  totalPaise: z.number().int(),
});

export const billSchema = z.object({
  id: z.uuid(),
  outletId: z.uuid(),
  status,
  orderType: channelSchema,
  tableLabel: z.string().nullable(),
  customerName: z.string().nullable(),
  customerPhone: z.string().nullable(),
  customerGstin: z.string().nullable(),
  notes: z.string().nullable(),
  lines: z.array(billLineSchema),
  discount: discountOut.nullable(),
  serviceCharge: z.object({
    /** The outlet's rate for this kind of order; 0 when it has none. */
    rateBps: z.number().int(),
    removed: z.boolean(),
    removedReason: z.string().nullable(),
  }),
  /** How the amounts below were worked out. */
  pricesIncludeTax: z.boolean(),
  chargeTax: z.boolean(),
  amounts: z.object({
    grossPaise: z.number().int(),
    itemDiscountPaise: z.number().int(),
    billDiscountPaise: z.number().int(),
    serviceChargePaise: z.number().int(),
    taxablePaise: z.number().int(),
    cgstPaise: z.number().int(),
    sgstPaise: z.number().int(),
    roundOffPaise: z.number().int(),
    totalPaise: z.number().int(),
    paidPaise: z.number().int(),
    /** What is still to be paid. */
    duePaise: z.number().int(),
  }),
  taxGroups: z.array(
    z.object({
      rateBps: z.number().int(),
      taxablePaise: z.number().int(),
      cgstPaise: z.number().int(),
      sgstPaise: z.number().int(),
    }),
  ),
  invoiceNumber: z.string().nullable(),
  createdAt: z.iso.datetime(),
  createdByName: z.string(),
});
export type Bill = z.infer<typeof billSchema>;

export const billSummarySchema = z.object({
  id: z.uuid(),
  status,
  orderType: channelSchema,
  tableLabel: z.string().nullable(),
  customerName: z.string().nullable(),
  invoiceNumber: z.string().nullable(),
  /** Units on the bill, voided lines left out. */
  itemCount: z.number().int(),
  totalPaise: z.number().int(),
  duePaise: z.number().int(),
  createdAt: z.iso.datetime(),
  createdByName: z.string(),
});
export type BillSummary = z.infer<typeof billSummarySchema>;

export const billingSetupSchema = z.object({
  /** The order types this outlet takes, in the order to offer them. */
  orderTypes: z.array(channelSchema),
  serviceChargeBps: z.number().int(),
  /** The order types the service charge is added to. */
  serviceChargeOrderTypes: z.array(channelSchema),
  pricesIncludeTax: z.boolean(),
  chargeTax: z.boolean(),
  /** The most this person may discount a bill by; null for no limit. */
  discountLimitBps: z.number().int().nullable(),
});
export type BillingSetup = z.infer<typeof billingSetupSchema>;
