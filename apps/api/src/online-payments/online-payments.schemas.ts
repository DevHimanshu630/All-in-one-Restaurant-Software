import { z } from 'zod';

export const startInput = z.object({
  /** Made by the till for each attempt. The same key never starts a second payment. */
  idempotencyKey: z.uuid({ error: 'Invalid payment key.' }),
});
export type StartInput = z.infer<typeof startInput>;

export const refundInput = z.object({
  idempotencyKey: z.uuid({ error: 'Invalid refund key.' }),
  /** Left out: everything that can still be refunded on this payment. */
  amountPaise: z
    .number({ error: 'Enter the amount.' })
    .int({ error: 'Enter the amount in paise, as a whole number.' })
    .min(1, { error: 'Enter an amount above zero.' })
    .max(1_000_000_000, { error: 'This amount is too large.' })
    .optional(),
  reason: z
    .string({ error: 'Say why the money is going back.' })
    .trim()
    .min(3, { error: 'Say why the money is going back.' })
    .max(200, { error: 'Keep the reason under 200 characters.' }),
});
export type RefundInput = z.infer<typeof refundInput>;

export const pretendInput = z.object({
  outcome: z.enum(['succeeded', 'failed'], { error: 'Unknown outcome.' }),
});

export const tokenParam = z
  .string()
  .regex(/^[A-Za-z0-9_-]{20,64}$/, {
    error: 'This payment link is not valid.',
  });
export const idParam = z.uuid({ error: 'Invalid id.' });
