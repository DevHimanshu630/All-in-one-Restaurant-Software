import { z } from 'zod';

const paise = (what: string, min = 1) =>
  z
    .number({ error: `Enter ${what}.` })
    .int({ error: 'Use at most two decimal places.' })
    .min(min, { error: min === 0 ? 'Enter 0 or more.' : 'Enter more than 0.' })
    .max(100_000_000, { error: 'Enter a smaller amount.' });
const reason = z.string().trim().min(3, { error: 'Enter a reason.' }).max(200);

export const openRegisterSchema = z.object({
  /** The cash in the drawer at the start, for giving change. */
  openingPaise: paise('the opening cash', 0),
});
export type OpenRegisterInput = z.infer<typeof openRegisterSchema>;

export const cashMovementSchema = z.object({
  type: z.enum(['in', 'out'], { error: 'Choose cash in or cash out.' }),
  amountPaise: paise('the amount'),
  reason,
});
export type CashMovementInput = z.infer<typeof cashMovementSchema>;

export const closeRegisterSchema = z.object({
  /** The cash counted in the drawer. */
  countedPaise: paise('the cash counted', 0),
  /** Needed when the count differs from what is expected. */
  note: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
});
export type CloseRegisterInput = z.infer<typeof closeRegisterSchema>;

export const cashSessionSchema = z.object({
  id: z.uuid(),
  status: z.enum(['open', 'closed']),
  openingPaise: z.number().int(),
  openedAt: z.iso.datetime(),
  openedByName: z.string(),
  /** Cash taken for bills, change already given back. */
  cashSalesPaise: z.number().int(),
  cashRefundsPaise: z.number().int(),
  cashInPaise: z.number().int(),
  cashOutPaise: z.number().int(),
  /** Opening + cash sales - cash refunds + cash in - cash out. */
  expectedPaise: z.number().int(),
  /** Everything taken while this session was open, by method. */
  totals: z.object({
    cash: z.number().int(),
    card: z.number().int(),
    upi: z.number().int(),
    online: z.number().int(),
    payments: z.number().int(),
  }),
  movements: z.array(
    z.object({
      id: z.uuid(),
      type: z.enum(['in', 'out']),
      amountPaise: z.number().int(),
      reason: z.string(),
      createdAt: z.iso.datetime(),
      createdByName: z.string(),
    }),
  ),
  countedPaise: z.number().int().nullable(),
  /** Counted minus expected: negative is short, positive is over. */
  differencePaise: z.number().int().nullable(),
  closeNote: z.string().nullable(),
  closedAt: z.iso.datetime().nullable(),
  closedByName: z.string().nullable(),
});
export type CashSession = z.infer<typeof cashSessionSchema>;

export const cashRegisterSchema = z.object({
  /** The open session, or null when the register is closed. */
  session: cashSessionSchema.nullable(),
  /** The last closed session, to carry its count forward as the next float. */
  lastClosed: z
    .object({ closedAt: z.iso.datetime(), countedPaise: z.number().int() })
    .nullable(),
});
export type CashRegister = z.infer<typeof cashRegisterSchema>;
