import { z } from 'zod';
import { paginationQuery } from '../common/pagination.js';
import { channelSchema } from '../menu/menu.schemas.js';

const blankToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;
const id = (what: string) => z.uuid({ error: `Invalid ${what} id.` });
export const orderIdSchema = id('order');
export const orderItemIdSchema = id('item');

const text = (max: number) =>
  z.preprocess(blankToNull, z.string().trim().max(max).nullable());
const reason = z.string().trim().min(3, { error: 'Enter a reason.' }).max(200);
const mobile = z.preprocess(
  blankToNull,
  z
    .string()
    .trim()
    .regex(/^(\+91)?[6-9]\d{9}$/, { error: 'Enter a 10-digit mobile number.' })
    .transform((value) => value.replace(/^\+91/, ''))
    .nullable(),
);
const quantity = z
  .number({ error: 'Enter a quantity.' })
  .int({ error: 'Enter a whole number.' })
  .min(1, { error: 'Enter 1 or more. To take the item off, remove it.' })
  .max(999, { error: 'Enter 999 or less.' });

export const ORDER_STATUSES = [
  'open',
  'confirmed',
  'preparing',
  'ready',
  'served',
  'completed',
  'cancelled',
  'merged',
] as const;

/** One item asked for: what, which size, which add-ons, how many, and a note for the kitchen. */
export const orderItemInputSchema = z.object({
  itemId: id('item'),
  variantId: id('variant').nullable().optional(),
  modifiers: z
    .array(
      z.object({
        groupId: id('add-on group'),
        optionIds: z.array(id('option')).max(20),
      }),
    )
    .max(20)
    .optional(),
  quantity: quantity.optional(),
  note: text(120).optional(),
});
export type OrderItemInput = z.infer<typeof orderItemInputSchema>;

const header = {
  /** A table of this outlet. Dine-in only. */
  tableId: id('table').nullable(),
  guests: z
    .number({ error: 'Enter the number of guests.' })
    .int({ error: 'Enter a whole number.' })
    .min(1, { error: 'Enter 1 or more.' })
    .max(999, { error: 'Enter 999 or less.' })
    .nullable(),
  /** The person serving the table. */
  waiterId: id('person').nullable(),
  /** A saved customer. Their name and mobile number are copied onto the order. */
  customerId: id('customer').nullable(),
  customerName: text(80),
  customerPhone: mobile,
  deliveryAddress: text(300),
  /** A landmark or instructions for the person delivering. */
  deliveryNotes: text(200),
  notes: text(200),
};

export const createOrderSchema = z
  .object({
    orderType: channelSchema,
    ...header,
    items: z.array(orderItemInputSchema).max(100),
  })
  .partial()
  .required({ orderType: true })
  .superRefine((order, ctx) => {
    if (order.orderType !== 'dine_in' && order.tableId) {
      ctx.addIssue({
        code: 'custom',
        path: ['tableId'],
        message: 'Only a dine-in order has a table.',
      });
    }
    if (order.orderType === 'delivery') {
      // The rider needs to know who, where, and a number to call.
      const needs: [keyof typeof order, string][] = [
        ['customerName', "Enter the customer's name."],
        ['customerPhone', "Enter the customer's mobile number."],
        ['deliveryAddress', 'Enter the delivery address.'],
      ];
      for (const [field, message] of needs) {
        if (
          !order[field] &&
          !(field !== 'deliveryAddress' && order.customerId)
        ) {
          ctx.addIssue({ code: 'custom', path: [field], message });
        }
      }
    }
  });
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const updateOrderSchema = z.object(header).partial();
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;

export const addItemsSchema = z.object({
  items: z
    .array(orderItemInputSchema)
    .min(1, { error: 'Choose at least one item.' })
    .max(100),
});
export type AddItemsInput = z.infer<typeof addItemsSchema>;

export const updateItemSchema = z.object({
  quantity: quantity.optional(),
  note: text(120).optional(),
  /** Needed to reduce an item that was sent to the kitchen. */
  reason: reason.optional(),
});
export type UpdateItemInput = z.infer<typeof updateItemSchema>;

export const removeItemSchema = z.object({ reason: reason.optional() });
export type RemoveItemInput = z.infer<typeof removeItemSchema>;

export const orderStatusSchema = z.object({
  status: z.enum(['preparing', 'ready', 'served', 'completed'], {
    error: 'Choose preparing, ready, served or completed.',
  }),
});
export type OrderStatusInput = z.infer<typeof orderStatusSchema>;

export const cancelOrderSchema = z.object({ reason });
export const prioritySchema = z.object({
  priority: z.enum(['normal', 'urgent'], { error: 'Choose normal or urgent.' }),
});
export const transferSchema = z.object({ tableId: id('table') });

/** The orders to fold into this one. */
export const mergeSchema = z.object({
  sourceIds: z
    .array(id('order'))
    .min(1, { error: 'Choose at least one order to merge.' })
    .max(20),
});
export type MergeInput = z.infer<typeof mergeSchema>;

/** The items, and how many of each, to move to a new order. */
export const splitSchema = z.object({
  items: z
    .array(z.object({ itemId: id('item'), quantity }))
    .min(1, { error: 'Choose at least one item to move.' })
    .max(100),
});
export type SplitInput = z.infer<typeof splitSchema>;

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use a date as YYYY-MM-DD.' })
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), {
    error: 'This date does not exist.',
  });

export const orderHistoryQuery = paginationQuery(['date'], {
  field: 'date',
  direction: 'desc',
})
  .extend({
    /** Business days, both included. */
    from: day.optional(),
    to: day.optional(),
    status: z.enum(ORDER_STATUSES, { error: 'Unknown status.' }).optional(),
    orderType: channelSchema.optional(),
    /** The person who took the order, or its waiter. */
    staffId: z.uuid({ error: 'Invalid person.' }).optional(),
    /** An order number, or part of a customer name, mobile number or table. */
    q: z.string().trim().max(60).optional(),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    path: ['to'],
    error: 'The end date is before the start date.',
  });
export type OrderHistoryQuery = z.infer<typeof orderHistoryQuery>;

const person = z.object({ id: z.uuid(), name: z.string() });

export const orderItemSchema = z.object({
  id: z.uuid(),
  itemId: z.uuid(),
  variantId: z.uuid().nullable(),
  name: z.string(),
  variantName: z.string().nullable(),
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
  note: z.string().nullable(),
  status: z.enum(['active', 'cancelled']),
  cancelReason: z.string().nullable(),
  /** True once the item has gone to the kitchen on a ticket. */
  sent: z.boolean(),
  /** The number of the ticket that took it to the kitchen. */
  kotNumber: z.number().int().nullable(),
  /** Unit price times quantity; 0 for a cancelled item. */
  amountPaise: z.number().int(),
});

const kotStatusSchema = z.enum([
  'new',
  'accepted',
  'preparing',
  'ready',
  'served',
  'cancelled',
]);

export const kotSchema = z.object({
  id: z.uuid(),
  /** 1, 2, 3… within the order. */
  number: z.number().int(),
  /** The ticket number of the day at the outlet, as the kitchen says it. */
  dayNumber: z.number().int(),
  /** `new`: items to prepare. `cancel`: items the kitchen must not prepare any more. */
  kind: z.enum(['new', 'cancel']),
  /** How far the kitchen has got with it. */
  status: kotStatusSchema,
  printCount: z.number().int(),
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  createdByName: z.string(),
  items: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      detail: z.string().nullable(),
      note: z.string().nullable(),
      quantity: z.number().int(),
      cancelledQuantity: z.number().int(),
      status: kotStatusSchema,
      /** The kitchen station that cooks it. */
      station: z.string().nullable(),
    }),
  ),
});

export const orderEventSchema = z.object({
  type: z.string(),
  at: z.iso.datetime(),
  byName: z.string(),
  detail: z.record(z.string(), z.unknown()),
});

export const orderSummarySchema = z.object({
  id: z.uuid(),
  outletId: z.uuid(),
  /** The number of the day, as staff say it: 27 is shown as "#27". */
  number: z.number().int(),
  businessDate: z.string(),
  orderType: channelSchema,
  /** The delivery app the order came from, with the app's own order number. Null when staff took it. */
  source: z
    .object({ key: z.string(), name: z.string(), ref: z.string() })
    .nullable(),
  status: z.enum(ORDER_STATUSES),
  priority: z.enum(['normal', 'urgent']),
  table: person.nullable(),
  guests: z.number().int().nullable(),
  waiter: person.nullable(),
  customerId: z.uuid().nullable(),
  customerName: z.string().nullable(),
  customerPhone: z.string().nullable(),
  /** Units on the order, cancelled items left out. */
  itemCount: z.number().int(),
  /** Units not yet sent to the kitchen. */
  unsentCount: z.number().int(),
  totalPaise: z.number().int(),
  bill: z
    .object({
      id: z.uuid(),
      status: z.string(),
      invoiceNumber: z.string().nullable(),
      totalPaise: z.number().int(),
      duePaise: z.number().int(),
    })
    .nullable(),
  createdAt: z.iso.datetime(),
  createdByName: z.string(),
});
export type OrderSummary = z.infer<typeof orderSummarySchema>;

export const orderSchema = orderSummarySchema.extend({
  deliveryAddress: z.string().nullable(),
  deliveryNotes: z.string().nullable(),
  notes: z.string().nullable(),
  items: z.array(orderItemSchema),
  kots: z.array(kotSchema),
  /** What the bill will come to before any discount. */
  amounts: z.object({
    grossPaise: z.number().int(),
    serviceChargePaise: z.number().int(),
    /** The outlet's packaging charge (takeaway) or delivery charge (delivery); 0 for none. */
    chargePaise: z.number().int(),
    taxPaise: z.number().int(),
    roundOffPaise: z.number().int(),
    totalPaise: z.number().int(),
  }),
  mergedInto: z.object({ id: z.uuid(), number: z.number().int() }).nullable(),
  splitFrom: z.object({ id: z.uuid(), number: z.number().int() }).nullable(),
  cancelReason: z.string().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  cancelledByName: z.string().nullable(),
  events: z.array(orderEventSchema),
});
export type Order = z.infer<typeof orderSchema>;
