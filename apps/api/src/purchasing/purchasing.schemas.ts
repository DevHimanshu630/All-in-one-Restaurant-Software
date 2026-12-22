import { z } from 'zod';
import {
  blankToNull,
  gstinSchema,
  phoneSchema,
  pinCodeSchema,
  stateSchema,
} from '../common/india.js';
import { paginationQuery } from '../common/pagination.js';
import { quantitySchema } from '../inventory/inventory.schemas.js';
import { dateSchema } from '../outlets/outlet-settings.schemas.js';

const id = (what: string) => z.uuid({ error: `Invalid ${what} id.` });
export const supplierIdSchema = id('supplier');
export const contactIdSchema = id('contact');
export const requisitionIdSchema = id('request');
export const orderIdSchema = id('purchase order');

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankToNull, schema.nullable().optional());
const optionalText = (max: number) =>
  optional(
    z
      .string()
      .trim()
      .max(max, { error: `Use at most ${max} characters.` }),
  );
const name = (max = 80) =>
  z
    .string({ error: 'Enter a name.' })
    .trim()
    .min(2, { error: 'Enter at least 2 characters.' })
    .max(max, { error: `Use at most ${max} characters.` });
const unit = z.string({ error: 'Choose a unit.' }).trim().min(1).max(40);
const paise = z
  .number({ error: 'Enter an amount.' })
  .int({ error: 'Enter the amount in paise.' })
  .min(0, { error: 'Enter 0 or more.' })
  .max(1_000_000_000, { error: 'This amount is too large.' });
const flag = z
  .enum(['true', 'false'], { error: 'Use true or false.' })
  .transform((value) => value === 'true');

// --- Suppliers ---------------------------------------------------------------

const supplierShape = {
  name: name(),
  /** Left empty, the next free code is given: S001, S002. */
  code: optional(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{1,12}$/, {
        error: 'Use up to 12 letters, digits or dashes.',
      }),
  ),
  /** Empty for a supplier who is not registered for GST. */
  gstin: optional(gstinSchema),
  pan: optional(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, {
        error: 'A PAN has 10 characters, for example AAPFU0939F.',
      }),
  ),
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  city: optionalText(100),
  state: optional(stateSchema),
  pinCode: optional(pinCodeSchema),
  /** Days allowed to pay a bill. 0 is payment on delivery. */
  paymentTermsDays: optional(
    z
      .number({ error: 'Enter the days.' })
      .int({ error: 'Enter whole days.' })
      .min(0, { error: 'Enter 0 or more.' })
      .max(365, { error: 'Enter 365 or less.' }),
  ),
  note: optionalText(300),
};
export const createSupplierSchema = z.object(supplierShape);
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export const updateSupplierSchema = z
  .object({ ...supplierShape, status: z.enum(['active', 'inactive']) })
  .partial();
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;

export const suppliersQuery = paginationQuery(['name', 'code', 'createdAt'], {
  field: 'name',
  direction: 'asc',
}).extend({
  search: z.string().trim().max(60).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});
export type SuppliersQuery = z.infer<typeof suppliersQuery>;

const contactShape = {
  name: name(60),
  role: optionalText(60),
  phone: optional(phoneSchema),
  whatsapp: optional(phoneSchema),
  email: optional(
    z
      .email({ error: 'Enter a valid email address.' })
      .trim()
      .toLowerCase()
      .max(120),
  ),
  /** The person to call first. Only one contact of a supplier is. */
  isPrimary: z.boolean().default(false),
  /** The person purchase orders are sent to. Only one contact is. */
  receivesOrders: z.boolean().default(false),
};
export const contactSchema = z.object(contactShape);
export type ContactInput = z.infer<typeof contactSchema>;
export const updateContactSchema = z.object(contactShape).partial();
export type UpdateContactInput = z.infer<typeof updateContactSchema>;

// --- Requests and orders -----------------------------------------------------

const requestLine = z.object({
  itemId: id('item'),
  quantity: quantitySchema,
  unit,
  note: optionalText(120),
});
const lines = <T extends z.ZodType>(line: T) =>
  z
    .array(line)
    .min(1, { error: 'Add at least one item.' })
    .max(200, { error: 'Use at most 200 lines.' });

export const requisitionSchema = z.object({
  neededOn: optional(dateSchema),
  note: optionalText(300),
  lines: lines(requestLine),
  /** Send it for a decision at once instead of keeping a draft. */
  submit: z.boolean().default(false),
});
export type RequisitionInput = z.infer<typeof requisitionSchema>;
export const requisitionsQuery = paginationQuery(['createdAt'], {
  field: 'createdAt',
  direction: 'desc',
}).extend({
  status: z
    .enum(['draft', 'submitted', 'approved', 'rejected', 'converted'])
    .optional(),
  mine: flag.optional(),
});
export type RequisitionsQuery = z.infer<typeof requisitionsQuery>;
export const convertSchema = z.object({ supplierId: supplierIdSchema });
export type ConvertInput = z.infer<typeof convertSchema>;

const orderLine = z.object({
  itemId: id('item'),
  quantity: quantitySchema,
  unit,
  /** Price of one `unit` before GST, in paise. */
  pricePaise: paise,
  gstRate: z
    .number({ error: 'Enter the GST rate.' })
    .min(0, { error: 'Enter 0 or more.' })
    .max(40, { error: 'Enter 40 or less.' })
    .default(0),
});
export const orderSchema = z.object({
  supplierId: supplierIdSchema,
  expectedOn: optional(dateSchema),
  note: optionalText(500),
  lines: lines(orderLine),
  /** Send it for approval at once instead of keeping a draft. */
  submit: z.boolean().default(false),
});
export type OrderInput = z.infer<typeof orderSchema>;
export const ordersQuery = paginationQuery(['createdAt'], {
  field: 'createdAt',
  direction: 'desc',
}).extend({
  status: z
    .enum(['draft', 'pending', 'approved', 'rejected', 'sent', 'cancelled'])
    .optional(),
  supplierId: supplierIdSchema.optional(),
  search: z.string().trim().max(60).optional(),
  /** Only orders waiting for a decision this person may give. */
  awaitingMe: flag.optional(),
});
export type OrdersQuery = z.infer<typeof ordersQuery>;

export const decisionSchema = z.object({
  note: optionalText(300),
});
export type DecisionInput = z.infer<typeof decisionSchema>;
export const rejectSchema = z.object({
  note: z
    .string({ error: 'Say why it is rejected.' })
    .trim()
    .min(3, { error: 'Say why it is rejected.' })
    .max(300, { error: 'Use at most 300 characters.' }),
});
export type RejectInput = z.infer<typeof rejectSchema>;

export const sendSchema = z.object({
  /** `email` sends the PDF; `other` records that it was handed over another way. */
  channel: z.enum(['email', 'other']).default('email'),
  /** Where to send it. Empty: the supplier's contact for purchase orders. */
  email: optional(
    z.email({ error: 'Enter a valid email address.' }).trim().toLowerCase(),
  ),
  /** For `other`: how it was given, such as WhatsApp or by hand. */
  how: optionalText(60),
});
export type SendInput = z.infer<typeof sendSchema>;
