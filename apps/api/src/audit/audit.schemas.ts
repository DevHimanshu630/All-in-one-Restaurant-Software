import { z } from 'zod';
import { paginationQuery } from '../common/pagination.js';

/** Actions shown under "Sign-ins". Everything else is a change. */
export const SIGN_IN_ACTIONS = [
  'auth.login',
  'auth.login_failed',
  'auth.logout',
] as const;

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use the date format YYYY-MM-DD.' })
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00+05:30`)), {
    error: 'This is not a real date.',
  });

export const listAuditQuery = paginationQuery(['createdAt'], {
  field: 'createdAt',
  direction: 'desc',
}).extend({
  /** `sign_in`: sign-ins, failed sign-ins and sign-outs. `changes`: everything else. */
  type: z.enum(['sign_in', 'changes']).optional(),
  userId: z.uuid({ error: 'Invalid user id.' }).optional(),
  /** First and last day to include, as dates in India time (Asia/Kolkata). */
  from: day.optional(),
  to: day.optional(),
});
export type ListAuditQuery = z.infer<typeof listAuditQuery>;

export const auditEntrySchema = z.object({
  id: z.uuid(),
  action: z.string(),
  /** Who did it. Empty when the person is not known, or was since removed. */
  user: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Extra facts about the action, for example the old and new role. Never secrets. */
  details: z.record(z.string(), z.unknown()),
  ip: z.string().nullable(),
  device: z.string(),
  createdAt: z.iso.datetime(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const auditListSchema = z.object({
  data: z.array(auditEntrySchema),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
});

export const AUDIT_EXAMPLE: AuditEntry = {
  id: '0c9b8a7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d',
  action: 'staff.role_changed',
  user: { id: '7b1e4c1a-2f6d-4a57-9d3e-5a8c0b1f2e34', name: 'Asha Verma' },
  details: {
    staffId: '9a2f6b1c-3d4e-4f5a-8b6c-7d8e9f0a1b2c',
    from: 'cashier',
    to: 'manager',
  },
  ip: '203.0.113.24',
  device: 'Chrome on Windows',
  createdAt: '2026-12-16T09:12:00.000Z',
};
