import { z } from 'zod';
import { gstinProblem, INDIAN_STATES } from '../common/india.js';

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use the date format YYYY-MM-DD.' })
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00+05:30`)), {
    error: 'This is not a real date.',
  });
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `Use at most ${max} characters.` })
    .default('');
const reason = z
  .string()
  .trim()
  .min(5, { error: 'Give the reason, in at least 5 characters.' })
  .max(500, { error: 'Use at most 500 characters.' });

export const cycleSchema = z.enum(['monthly', 'yearly'], {
  error: 'Choose monthly or yearly.',
});
export const planCodeSchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,29}$/, {
    error:
      'Use 2 to 30 small letters, digits or underscores, starting with a letter.',
  });

export const choiceInput = z.object({
  planCode: planCodeSchema,
  cycle: cycleSchema,
});
export type ChoiceInput = z.infer<typeof choiceInput>;

export const billingInput = z
  .object({
    legalName: z
      .string()
      .trim()
      .min(2, { error: 'Enter the name to put on the invoice.' })
      .max(120, { error: 'Use at most 120 characters.' }),
    addressLine1: text(120),
    addressLine2: text(120),
    city: text(60),
    state: z.enum(
      INDIAN_STATES.map((s) => s.code),
      { error: 'Choose the state.' },
    ),
    pinCode: z
      .union([
        z.literal(''),
        z
          .string()
          .regex(/^[1-9]\d{5}$/, { error: 'Enter a 6-digit PIN code.' }),
      ])
      .default(''),
    gstin: z.string().trim().toUpperCase().default(''),
  })
  .superRefine((value, ctx) => {
    if (!value.gstin) return;
    const problem = gstinProblem(value.gstin);
    if (problem)
      ctx.addIssue({ code: 'custom', path: ['gstin'], message: problem });
    // The first two digits of a GSTIN are the state it is registered in.
    else if (value.gstin.slice(0, 2) !== value.state)
      ctx.addIssue({
        code: 'custom',
        path: ['gstin'],
        message: 'This GSTIN belongs to another state than the one chosen.',
      });
  });

export const cancelInput = z.object({
  reason: z
    .string()
    .trim()
    .max(500, { error: 'Use at most 500 characters.' })
    .optional(),
});
export const payInput = z.object({
  invoiceId: z.uuid({ error: 'Invalid invoice.' }),
});
export const simulateInput = z.object({
  orderId: z
    .string()
    .regex(/^test_order_[a-f0-9]{32}$/, { error: 'Invalid payment.' }),
  outcome: z.enum(['success', 'failure', 'wrong_amount']),
});

export const invoicesQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['issued', 'paid', 'void']).optional(),
  from: day.optional(),
  to: day.optional(),
});

// ── Platform ──────────────────────────────────────────────────────────────

export const planInput = z.object({
  code: planCodeSchema.optional(),
  name: z
    .string()
    .trim()
    .min(2, { error: 'Enter a name.' })
    .max(40, { error: 'Use at most 40 characters.' }),
  description: text(200),
  displayOrder: z.coerce.number().int().min(0).max(1000).default(0),
});
export const priceInput = z.object({
  cycle: cycleSchema,
  amountPaise: z
    .number({ error: 'Enter the price.' })
    .int({ error: 'The price must be whole paise.' })
    .min(0, { error: 'The price cannot be negative.' })
    .max(100_000_000, { error: 'At most Rs 10,00,000.' }),
});
export const planStatusInput = z.object({
  status: z.enum(['active', 'archived']),
});
export const contentsInput = z.record(
  z.string(),
  z.union([z.boolean(), z.number(), z.null()]),
);

const METHODS = ['bank_transfer', 'upi', 'cheque', 'cash', 'other'] as const;
export const manualActivationInput = z.object({
  planCode: planCodeSchema,
  cycle: cycleSchema,
  method: z.enum(METHODS, { error: 'Choose how it was paid.' }),
  reference: z.string().trim().max(80).optional(),
  reason,
});
export const recordPaymentInput = z.object({
  invoiceId: z.uuid({ error: 'Invalid invoice.' }),
  method: z.enum(METHODS, { error: 'Choose how it was paid.' }),
  reference: z.string().trim().max(80).optional(),
  reason,
});
export const extendInput = z.object({
  days: z
    .number({ error: 'Enter a number of days.' })
    .int({ error: 'Enter whole days.' })
    .min(1, { error: 'At least 1 day.' })
    .max(90, { error: 'At most 90 days.' }),
  reason,
});

export const rangeQuery = z
  .object({ from: day, to: day })
  .refine((value) => value.from <= value.to, {
    error: 'The start date is after the end date.',
  })
  .refine(
    (value) =>
      Date.parse(value.to) - Date.parse(value.from) <= 400 * 86_400_000,
    { error: 'Choose at most 400 days.' },
  );
export const statsListQuery = z.object({
  kind: z.enum([
    'trials',
    'new_paying',
    'upgrades',
    'downgrades',
    'cancellations',
  ]),
  from: day,
  to: day,
});
export const upcomingQuery = z.object({
  days: z.coerce.number().int().min(1).max(90).default(30),
});
