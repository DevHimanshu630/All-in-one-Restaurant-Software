import { z } from 'zod';
import { paginationQuery } from '../common/pagination.js';
import { channelSchema } from '../menu/menu.schemas.js';
import { dateSchema } from '../outlets/outlet-settings.schemas.js';

const id = (what: string) => z.uuid({ error: `Invalid ${what} id.` });
export const stationIdSchema = id('station');
export const kotIdSchema = id('ticket');

export const KOT_STATUSES = [
  'new',
  'accepted',
  'preparing',
  'ready',
  'served',
  'cancelled',
] as const;
const kotStatus = z.enum(KOT_STATUSES);

// --- Stations ---------------------------------------------------------------

const stationName = z
  .string({ error: 'Enter a name.' })
  .trim()
  .min(2, { error: 'Enter at least 2 characters.' })
  .max(30, { error: 'Use at most 30 characters.' });
const targetMinutes = z
  .number({ error: 'Enter the minutes.' })
  .int({ error: 'Enter whole minutes.' })
  .min(1, { error: 'Enter 1 or more.' })
  .max(240, { error: 'Enter 240 or less.' })
  .nullable();

export const createStationSchema = z.object({
  name: stationName,
  /** Minutes a ticket should take here. `null` follows the outlet's target. */
  targetMinutes: targetMinutes.optional(),
});
export type CreateStationInput = z.infer<typeof createStationSchema>;

export const updateStationSchema = z
  .object({
    name: stationName,
    targetMinutes,
    status: z.enum(['active', 'inactive']),
    /** `true` makes this the station for items with no station of their own. */
    isDefault: z.literal(true),
  })
  .partial();
export type UpdateStationInput = z.infer<typeof updateStationSchema>;

export const stationSchema = z.object({
  id: z.uuid(),
  outletId: z.uuid(),
  name: z.string(),
  isDefault: z.boolean(),
  status: z.enum(['active', 'inactive']),
  targetMinutes: z.number().int().nullable(),
  /** Categories and single items sent here by a rule. */
  categoryCount: z.number().int(),
  itemCount: z.number().int(),
});
export type Station = z.infer<typeof stationSchema>;

export const routesSchema = z.object({
  stations: z.array(stationSchema),
  categories: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      /** The station of this category; `null` means the default station. */
      stationId: z.uuid().nullable(),
      items: z.array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          /** Set only when the item goes somewhere else than its category. */
          stationId: z.uuid().nullable(),
        }),
      ),
    }),
  ),
});
export type Routes = z.infer<typeof routesSchema>;

export const setRoutesSchema = z.object({
  /** `stationId: null` removes the rule, so the default station applies. */
  categories: z
    .array(
      z.object({
        categoryId: id('category'),
        stationId: id('station').nullable(),
      }),
    )
    .max(500)
    .optional(),
  /** `stationId: null` removes the rule, so the item follows its category. */
  items: z
    .array(
      z.object({ itemId: id('item'), stationId: id('station').nullable() }),
    )
    .max(2000)
    .optional(),
});
export type SetRoutesInput = z.infer<typeof setRoutesSchema>;

// --- Tickets ----------------------------------------------------------------

const stamp = z.iso.datetime().nullable();
export const kitchenItemSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  detail: z.string().nullable(),
  note: z.string().nullable(),
  quantity: z.number().int(),
  /** How many of them were taken back after the ticket was sent. */
  cancelledQuantity: z.number().int(),
  status: kotStatus,
  station: z.object({ id: z.uuid().nullable(), name: z.string() }).nullable(),
  cancelReason: z.string().nullable(),
  /** On a cancellation ticket: how far the item had got when it was cancelled. */
  wasStatus: kotStatus.nullable(),
  seenAt: stamp,
  seenByName: z.string().nullable(),
  /** On a cancellation ticket: the kitchen said the food had already been made. */
  wasted: z.boolean().nullable(),
  acceptedAt: stamp,
  preparingAt: stamp,
  readyAt: stamp,
  servedAt: stamp,
});

const step = z.object({ at: z.iso.datetime(), byName: z.string() }).nullable();
export const kitchenTicketSchema = z.object({
  id: z.uuid(),
  outletId: z.uuid(),
  /** The ticket number of the day at this outlet, as the kitchen says it. */
  number: z.number().int(),
  businessDate: z.string(),
  /** `new`: items to prepare. `cancel`: items the kitchen must stop preparing. */
  kind: z.enum(['new', 'cancel']),
  /** How far along the ticket is, for the items shown. */
  status: kotStatus,
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  createdByName: z.string(),
  order: z.object({
    id: z.uuid(),
    number: z.number().int(),
    orderType: channelSchema,
    /** The delivery app the order came from, by name; null otherwise. */
    source: z.string().nullable(),
    tableName: z.string().nullable(),
    priority: z.enum(['normal', 'urgent']),
    waiterId: z.uuid().nullable(),
    waiterName: z.string().nullable(),
    customerName: z.string().nullable(),
    notes: z.string().nullable(),
  }),
  items: z.array(kitchenItemSchema),
  /** Minutes this ticket should take, or `null` when no target is set. */
  targetMinutes: z.number().int().nullable(),
  accepted: step,
  preparing: step,
  ready: step,
  served: step,
  cancelledAt: stamp,
  /** Times a paper copy was printed. */
  printCount: z.number().int(),
});
export type KitchenTicket = z.infer<typeof kitchenTicketSchema>;

export const boardQuery = z.object({
  /** Show one station's items only. Leave out for all stations. */
  stationId: id('station').optional(),
});
export type BoardQuery = z.infer<typeof boardQuery>;

export const boardSchema = z.object({
  /** Tickets with something still to cook: urgent first, then oldest first. */
  tickets: z.array(kitchenTicketSchema),
  /** Tickets that are ready and not yet served, newest first. */
  ready: z.array(kitchenTicketSchema),
  /** Cancellations the kitchen has not yet confirmed it saw. */
  cancellations: z.array(kitchenTicketSchema),
  stations: z.array(stationSchema),
  settings: z.object({
    acceptStep: z.boolean(),
    targetMinutes: z.number().int().nullable(),
    kotPrinting: z.boolean(),
    paperWidth: z.string(),
  }),
  /** The server's clock, so timers are right even when the screen's clock is not. */
  serverTime: z.iso.datetime(),
});
export type Board = z.infer<typeof boardSchema>;

export const ticketActionSchema = z.object({
  /** Only these items of the ticket. Leave out for every item that can take the step. */
  itemIds: z.array(id('item')).min(1).max(100).optional(),
  /** Only the items of this station. */
  stationId: id('station').optional(),
});
export type TicketActionInput = z.infer<typeof ticketActionSchema>;

export const seenSchema = z.object({
  stationId: id('station').optional(),
  /** The food had already been made when the cancellation arrived. */
  wasted: z.boolean().optional(),
});
export type SeenInput = z.infer<typeof seenSchema>;

export const printResultSchema = z.object({
  /** True when this ticket was printed before: the copy must say "Duplicate". */
  duplicate: z.boolean(),
  printCount: z.number().int(),
});

// --- History and timing -----------------------------------------------------

export const kitchenHistoryQuery = paginationQuery(['createdAt'], {
  field: 'createdAt',
  direction: 'desc',
}).extend({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  stationId: id('station').optional(),
  status: z.enum(['all', 'completed', 'cancelled']).default('all'),
  /** A ticket number or an order number. */
  q: z.string().trim().max(20).optional(),
});
export type KitchenHistoryQuery = z.infer<typeof kitchenHistoryQuery>;

export const performanceQuery = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  stationId: id('station').optional(),
});
export type PerformanceQuery = z.infer<typeof performanceQuery>;

const seconds = z.number().int().nullable();
const timing = {
  tickets: z.number().int(),
  /** Sent to the kitchen until cooking started. */
  avgWaitSeconds: seconds,
  /** Cooking started until ready. */
  avgPrepSeconds: seconds,
  /** Sent to the kitchen until ready. */
  avgTotalSeconds: seconds,
  late: z.number().int(),
};
export const performanceSchema = z.object({
  from: z.string(),
  to: z.string(),
  summary: z.object(timing),
  byDay: z.array(z.object({ date: z.string(), ...timing })),
  byHour: z.array(z.object({ hour: z.number().int(), ...timing })),
  byStation: z.array(
    z.object({ stationId: z.uuid().nullable(), name: z.string(), ...timing }),
  ),
  /** Tickets that took longer than their target, slowest first. */
  lateTickets: z.array(
    z.object({
      id: z.uuid(),
      number: z.number().int(),
      businessDate: z.string(),
      orderNumber: z.number().int(),
      station: z.string(),
      createdAt: z.iso.datetime(),
      totalSeconds: z.number().int(),
      targetMinutes: z.number().int(),
    }),
  ),
});
export type Performance = z.infer<typeof performanceSchema>;
