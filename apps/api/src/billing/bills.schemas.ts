import { z } from 'zod';
import { paginationQuery } from '../common/pagination.js';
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

const paymentMethod = z.enum(['cash', 'card', 'upi'], {
  error: 'Choose cash, card or UPI.',
});
const paise = (what: string) =>
  z
    .number({ error: `Enter ${what}.` })
    .int({ error: 'Use at most two decimal places.' })
    .min(1, { error: 'Enter more than 0.' })
    .max(100_000_000, { error: 'Enter a smaller amount.' });

/**
 * One part of a bill's payment. Cash: send what the guest handed over; the
 * change is worked out. Card or UPI: send the amount, which cannot be more
 * than what is still due.
 */
/** How money on a bill was paid, including money that came through the payment gateway. */
const anyMethod = z.enum(['cash', 'card', 'upi', 'online']);

export const paymentSchema = z
  .object({
    /** Made by the till for each attempt. The same key never makes a second payment. */
    idempotencyKey: z.uuid({ error: 'Invalid payment key.' }),
    method: paymentMethod,
    /** What goes towards the bill. For cash it may be left out: all that is due, or all that was handed over if less. */
    amountPaise: paise('the amount').optional(),
    /** Cash only: what the guest handed over. */
    tenderedPaise: paise('the cash received').optional(),
    /** The UPI transaction number or the card machine's approval number. */
    reference: z.preprocess(
      blankToNull,
      z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9/-]{4,40}$/, {
          error: 'Use 4 to 40 letters or digits.',
        })
        .nullable()
        .optional(),
    ),
    cardLast4: z.preprocess(
      blankToNull,
      z
        .string()
        .trim()
        .regex(/^\d{4}$/, { error: 'Enter the last 4 digits only.' })
        .nullable()
        .optional(),
    ),
  })
  .superRefine((p, ctx) => {
    if (p.method === 'cash' && p.tenderedPaise === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['tenderedPaise'],
        message: 'Enter the cash received.',
      });
    }
    if (p.method !== 'cash' && p.amountPaise === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['amountPaise'],
        message: 'Enter the amount.',
      });
    }
    if (p.method !== 'cash' && p.tenderedPaise !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['tenderedPaise'],
        message: 'Only cash has an amount received.',
      });
    }
    if (p.method !== 'card' && p.cardLast4) {
      ctx.addIssue({
        code: 'custom',
        path: ['cardLast4'],
        message: 'Only a card payment has card digits.',
      });
    }
    // A whole card number must never be typed into, or kept by, this system.
    if (p.reference && /^\d{12,19}$/.test(p.reference) && p.method === 'card') {
      ctx.addIssue({
        code: 'custom',
        path: ['reference'],
        message:
          'Enter the approval number from the card machine, never the card number.',
      });
    }
  });
export type PaymentInput = z.infer<typeof paymentSchema>;

export const paymentOutSchema = z.object({
  id: z.uuid(),
  method: anyMethod,
  amountPaise: z.number().int(),
  tenderedPaise: z.number().int().nullable(),
  changePaise: z.number().int(),
  reference: z.string().nullable(),
  cardLast4: z.string().nullable(),
  createdAt: z.iso.datetime(),
  createdByName: z.string(),
});

/**
 * Money given back on a bill. Send an amount, or the items it is for (the
 * amount is then worked out from them), or both.
 */
export const refundSchema = z
  .object({
    idempotencyKey: z.uuid({ error: 'Invalid refund key.' }),
    /** How the money goes back. It must be a way the bill was paid. */
    method: paymentMethod,
    amountPaise: paise('the amount').optional(),
    items: z
      .array(
        z.object({
          lineId: id('line'),
          quantity: z
            .number({ error: 'Enter a quantity.' })
            .int({ error: 'Enter a whole number.' })
            .min(1, { error: 'Enter 1 or more.' }),
        }),
      )
      .max(100)
      .optional(),
    reason,
  })
  .refine((r) => r.amountPaise !== undefined || (r.items?.length ?? 0) > 0, {
    path: ['amountPaise'],
    error: 'Enter the amount to refund, or choose the items.',
  });
export type RefundInput = z.infer<typeof refundSchema>;

export const refundOutSchema = z.object({
  id: z.uuid(),
  method: anyMethod,
  amountPaise: z.number().int(),
  reason: z.string(),
  items: z.array(z.object({ name: z.string(), quantity: z.number().int() })),
  createdAt: z.iso.datetime(),
  createdByName: z.string(),
});

/** One thing that happened to a bill, for its timeline. */
export const billEventSchema = z.object({
  type: z.enum([
    'created',
    'issued',
    'payment',
    'refund',
    'printed',
    'cancelled',
  ]),
  at: z.iso.datetime(),
  byName: z.string(),
  /** Method and amount, the reason, "Duplicate copy"...; null when there is nothing to add. */
  detail: z.string().nullable(),
  amountPaise: z.number().int().nullable(),
});

/** The seller's details as printed on an issued bill. */
export const sellerSchema = z.object({
  restaurantName: z.string(),
  legalName: z.string().nullable(),
  outletName: z.string(),
  addressLines: z.array(z.string()),
  stateCode: z.string().nullable(),
  phone: z.string().nullable(),
  gstin: z.string().nullable(),
  fssaiNumber: z.string().nullable(),
  header: z.string(),
  footer: z.string(),
});
export type Seller = z.infer<typeof sellerSchema>;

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
  /** The HSN or SAC code copied from the menu, for the tax invoice. */
  hsnCode: z.string().nullable(),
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
  /** A fixed charge of the outlet: packaging for takeaway, delivery for delivery. Null when there is none. */
  charge: z
    .object({
      label: z.string(),
      amountPaise: z.number().int(),
      taxRateBps: z.number().int(),
    })
    .nullable(),
  /** How the amounts below were worked out. */
  pricesIncludeTax: z.boolean(),
  chargeTax: z.boolean(),
  amounts: z.object({
    grossPaise: z.number().int(),
    itemDiscountPaise: z.number().int(),
    billDiscountPaise: z.number().int(),
    serviceChargePaise: z.number().int(),
    chargePaise: z.number().int(),
    taxablePaise: z.number().int(),
    cgstPaise: z.number().int(),
    sgstPaise: z.number().int(),
    roundOffPaise: z.number().int(),
    totalPaise: z.number().int(),
    paidPaise: z.number().int(),
    /** What is still to be paid. */
    duePaise: z.number().int(),
    refundedPaise: z.number().int(),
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
  /** The order this bill was made from; null for a bill made at the counter. Its items are changed on the order. */
  order: z.object({ id: z.uuid(), number: z.number().int() }).nullable(),
  /** What the issued document is: a tax invoice (regular GST), a bill of supply (composition) or a plain bill. Null for a draft. */
  documentType: z.enum(['tax_invoice', 'bill_of_supply', 'bill']).nullable(),
  seller: sellerSchema.nullable(),
  /** The business day the bill was issued on, `YYYY-MM-DD`. */
  businessDate: z.string().nullable(),
  issuedAt: z.iso.datetime().nullable(),
  issuedByName: z.string().nullable(),
  payments: z.array(paymentOutSchema),
  refunds: z.array(refundOutSchema),
  /** What can still be refunded, by the way it was paid. */
  refundable: z.object({
    cash: z.number().int(),
    card: z.number().int(),
    upi: z.number().int(),
    online: z.number().int(),
  }),
  /** How many times the bill was printed. Any print after the first is a duplicate. */
  printCount: z.number().int(),
  events: z.array(billEventSchema),
  cancelReason: z.string().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  cancelledByName: z.string().nullable(),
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
  /** How guests can pay at this outlet, in the order to offer them. */
  paymentMethods: z.array(z.enum(['cash', 'card', 'upi'])),
  /** The paper of the outlet's default receipt printer; 80 mm when none is set up. */
  receiptPaper: z.enum(['58mm', '80mm', 'a4']),
  /** Open the print window for the receipt as soon as a bill is paid. */
  printAfterPayment: z.boolean(),
});

export const printResultSchema = z.object({
  /** True when the bill was already printed as it stands now: the copy is marked "Duplicate". */
  duplicate: z.boolean(),
  /** How many times the bill has been printed, this one included. */
  copy: z.number().int(),
  bill: billSchema,
});
export type PrintResult = z.infer<typeof printResultSchema>;
export type BillingSetup = z.infer<typeof billingSetupSchema>;

/** `status`: `unpaid` is issued with nothing paid; `refunded` is any bill with money given back. */
export const HISTORY_STATUSES = [
  'draft',
  'unpaid',
  'part_paid',
  'paid',
  'refunded',
  'cancelled',
] as const;
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use a date as YYYY-MM-DD.' })
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), {
    error: 'This date does not exist.',
  });

export const billHistoryQuery = paginationQuery(['date'], {
  field: 'date',
  direction: 'desc',
})
  .extend({
    /** Business days, both included. */
    from: day.optional(),
    to: day.optional(),
    status: z.enum(HISTORY_STATUSES, { error: 'Unknown status.' }).optional(),
    method: anyMethod.optional(),
    /** The person who issued the bill, or made it if it is not issued. */
    cashierId: z.uuid({ error: 'Invalid person.' }).optional(),
    /** Part of a bill number, a table or a customer name. */
    q: z.string().trim().max(60).optional(),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    path: ['to'],
    error: 'The end date is before the start date.',
  });
export type BillHistoryQuery = z.infer<typeof billHistoryQuery>;

export const billHistoryRowSchema = billSummarySchema.extend({
  paidPaise: z.number().int(),
  refundedPaise: z.number().int(),
  /** When it was issued; for a draft, when it was started. */
  at: z.iso.datetime(),
  cashierName: z.string(),
  /** The ways it was paid, in the order they were first used. */
  methods: z.array(anyMethod),
  cancelReason: z.string().nullable(),
});
export type BillHistoryRow = z.infer<typeof billHistoryRowSchema>;

export const cashierSchema = z.object({ id: z.uuid(), name: z.string() });
