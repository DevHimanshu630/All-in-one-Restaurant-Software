import { z } from 'zod';

export const PRINTER_PURPOSES = ['receipt', 'kitchen'] as const;
export const PAPER_WIDTHS = ['58mm', '80mm', 'a4'] as const;

const name = z
  .string({ error: 'Enter a name.' })
  .trim()
  .min(2, { error: 'Enter at least 2 characters.' })
  .max(40, { error: 'Use at most 40 characters.' });
const purpose = z.enum(PRINTER_PURPOSES, {
  error: 'Choose what the printer is for.',
});
const paperWidth = z.enum(PAPER_WIDTHS, { error: 'Choose the paper width.' });

export const printerIdSchema = z.uuid({ error: 'Invalid printer id.' });

export const createPrinterSchema = z.object({
  name,
  purpose,
  paperWidth,
  /** Use this printer for its purpose unless another is chosen. The first printer of a purpose is the default anyway. */
  isDefault: z.boolean().optional(),
});
export type CreatePrinterInput = z.infer<typeof createPrinterSchema>;

export const updatePrinterSchema = z
  .object({
    name,
    purpose,
    paperWidth,
    isDefault: z.boolean(),
    status: z.enum(['active', 'inactive']),
  })
  .partial();
export type UpdatePrinterInput = z.infer<typeof updatePrinterSchema>;

export const printerSchema = z.object({
  id: z.uuid(),
  outletId: z.uuid(),
  name: z.string(),
  purpose,
  paperWidth,
  isDefault: z.boolean(),
  status: z.enum(['active', 'inactive']),
});
export type Printer = z.infer<typeof printerSchema>;
