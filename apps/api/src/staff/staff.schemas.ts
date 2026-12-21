import { z } from 'zod';
import { emailSchema, mobileSchema } from '../auth/identifiers.js';
import { paginationQuery } from '../common/pagination.js';

const role = z.enum(
  ['owner', 'manager', 'cashier', 'waiter', 'kitchen', 'storekeeper'],
  { error: 'Choose a role.' },
);

const outletIds = z
  .array(z.uuid({ error: 'Invalid outlet id.' }))
  .max(200)
  .transform((ids) => [...new Set(ids)]);

export const setOutletsSchema = z.object({ outletIds });
export type SetOutletsInput = z.infer<typeof setOutletsSchema>;

const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

export const createStaffSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, { error: "Enter the person's name." })
      .max(100),
    role,
    email: z.preprocess(blankToUndefined, emailSchema.optional()),
    mobile: z.preprocess(blankToUndefined, mobileSchema.optional()),
    /**
     * The outlets the person works at. May be left out when the restaurant
     * has one outlet. Ignored for an owner, who has every outlet.
     */
    outletIds: outletIds.optional(),
  })
  .refine((v) => v.email !== undefined || v.mobile !== undefined, {
    path: ['mobile'],
    error: 'Enter a mobile number or an email. The person signs in with it.',
  });
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

export const changeRoleSchema = z.object({ role });
export type ChangeRoleInput = z.infer<typeof changeRoleSchema>;

export const deactivateSchema = z.object({
  reason: z.string().trim().min(3, { error: 'Enter a reason.' }).max(300),
});
export type DeactivateInput = z.infer<typeof deactivateSchema>;

export const staffIdSchema = z.uuid({ error: 'Invalid staff id.' });

export const listStaffQuery = paginationQuery(['name', 'createdAt', 'role'], {
  field: 'name',
  direction: 'asc',
}).extend({
  status: z.enum(['active', 'deactivated']).optional(),
  q: z.string().trim().max(100).optional(),
});
export type ListStaffQuery = z.infer<typeof listStaffQuery>;

export const staffSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string().nullable(),
  mobile: z.string().nullable(),
  role,
  status: z.enum(['active', 'deactivated']),
  mustChangePassword: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  deactivatedAt: z.iso.datetime().nullable(),
  deactivationReason: z.string().nullable(),
  /** The outlets the person is assigned to. Empty for an owner, who has all. */
  outletIds: z.array(z.uuid()),
});
export type Staff = z.infer<typeof staffSchema>;

export const staffListSchema = z.object({
  data: z.array(staffSchema),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
});

export const staffWithPasswordSchema = z.object({
  staff: staffSchema,
  /** Shown once. The person must replace it the first time they sign in. */
  temporaryPassword: z.string(),
});
export type StaffWithPassword = z.infer<typeof staffWithPasswordSchema>;

export const STAFF_EXAMPLE: Staff = {
  id: '9a2f6b1c-3d4e-4f5a-8b6c-7d8e9f0a1b2c',
  name: 'Ravi Kumar',
  email: null,
  mobile: '+919812345678',
  role: 'cashier',
  status: 'active',
  mustChangePassword: true,
  lastLoginAt: null,
  createdAt: '2026-12-16T07:30:00.000Z',
  deactivatedAt: null,
  deactivationReason: null,
  outletIds: ['6d5c4b3a-2f1e-4d0c-9b8a-7f6e5d4c3b2a'],
};
