import { z } from 'zod';
import {
  addressShape,
  blankToNull,
  fssaiSchema,
  gstinSchema,
  phoneSchema,
  stateSchema,
} from '../common/india.js';
import { isTimeZone } from '../common/business-time.js';
import { paginationQuery } from '../common/pagination.js';
import { businessDayStartSchema } from './outlet-settings.schemas.js';

const gstType = z.enum(['regular', 'composition', 'unregistered'], {
  error: 'Choose a GST type.',
});

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use the date format YYYY-MM-DD.' })
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), {
    error: 'This is not a real date.',
  });

const outletShape = {
  name: z
    .string()
    .trim()
    .min(2, { error: "Enter the outlet's name." })
    .max(100),
  /** A short code used on bills and reports, for example BAN for Bandra. */
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,10}$/, {
      error: 'Use 2 to 10 letters or digits, with no spaces.',
    }),
  phone: z.preprocess(blankToNull, phoneSchema.nullable()),
  ...addressShape,
  gstType,
  gstin: z.preprocess(blankToNull, gstinSchema.nullable()),
  fssaiNumber: z.preprocess(blankToNull, fssaiSchema.nullable()),
  fssaiExpiry: z.preprocess(blankToNull, date.nullable()),
  timezone: z
    .string()
    .refine(isTimeZone, { error: 'Choose a timezone from the list.' }),
  /** Only rupees for now. */
  currency: z.enum(['INR'], { error: 'Only INR is supported for now.' }),
  /** Outlet time at which a new business day starts, `HH:MM`. */
  businessDayStart: businessDayStartSchema,
};

export const createOutletSchema = z.object({
  ...outletShape,
  phone: outletShape.phone.optional(),
  addressLine2: outletShape.addressLine2.optional(),
  area: outletShape.area.optional(),
  gstin: outletShape.gstin.optional(),
  fssaiNumber: outletShape.fssaiNumber.optional(),
  fssaiExpiry: outletShape.fssaiExpiry.optional(),
  timezone: outletShape.timezone.optional(),
  currency: outletShape.currency.optional(),
  businessDayStart: outletShape.businessDayStart.optional(),
});
export type CreateOutletInput = z.infer<typeof createOutletSchema>;

export const updateOutletSchema = z.object(outletShape).partial();
export type UpdateOutletInput = z.infer<typeof updateOutletSchema>;

export const outletIdSchema = z.uuid({ error: 'Invalid outlet id.' });

export const deactivateOutletSchema = z.object({
  reason: z.string().trim().min(3, { error: 'Enter a reason.' }).max(300),
});
export type DeactivateOutletInput = z.infer<typeof deactivateOutletSchema>;

export const listOutletsQuery = paginationQuery(['name', 'code', 'createdAt'], {
  field: 'name',
  direction: 'asc',
}).extend({
  status: z.enum(['active', 'inactive']).optional(),
  /** Matches the name or the code. */
  q: z.string().trim().max(100).optional(),
  city: z.string().trim().max(100).optional(),
});
export type ListOutletsQuery = z.infer<typeof listOutletsQuery>;

export const outletSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  code: z.string(),
  phone: z.string().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  area: z.string().nullable(),
  city: z.string().nullable(),
  state: stateSchema.nullable(),
  pinCode: z.string().nullable(),
  gstType,
  gstin: z.string().nullable(),
  fssaiNumber: z.string().nullable(),
  fssaiExpiry: z.string().nullable(),
  timezone: z.string(),
  currency: z.string(),
  businessDayStart: z.string(),
  status: z.enum(['active', 'inactive']),
  deactivatedAt: z.iso.datetime().nullable(),
  deactivationReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type Outlet = z.infer<typeof outletSchema>;

export const outletListSchema = z.object({
  data: z.array(outletSchema),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
});

export const OUTLET_EXAMPLE: Outlet = {
  id: '6d5c4b3a-2f1e-4d0c-9b8a-7f6e5d4c3b2a',
  name: 'Spice Garden Bandra',
  code: 'BAN',
  phone: '+912223456789',
  addressLine1: '14 Linking Road',
  addressLine2: null,
  area: 'Bandra West',
  city: 'Mumbai',
  state: '27',
  pinCode: '400050',
  gstType: 'regular',
  gstin: '27AAPFU0939F1ZV',
  fssaiNumber: '10012345000123',
  fssaiExpiry: '2027-03-31',
  timezone: 'Asia/Kolkata',
  currency: 'INR',
  businessDayStart: '04:00',
  status: 'active',
  deactivatedAt: null,
  deactivationReason: null,
  createdAt: '2026-12-16T07:30:00.000Z',
};
