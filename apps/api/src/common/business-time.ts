/**
 * Opening hours and business days. All times of day are local to the outlet,
 * written `HH:MM` on a 24-hour clock; instants are stored in UTC and turned
 * into outlet time here.
 */

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const DAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;
export type Day = (typeof DAYS)[number];

/**
 * One stretch of opening time. When `closes` is not after `opens` the slot
 * runs past midnight and ends on the next day: 18:00–01:00.
 */
export interface Slot {
  opens: string;
  closes: string;
}
export type WeeklyHours = Record<Day, Slot[]>;

const DAY_MINUTES = 24 * 60;

export const toMinutes = (time: string): number =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Minutes from the start of the slot's day to its end; more than 1440 if it ends after midnight. */
const endOf = (slot: Slot): number => {
  const opens = toMinutes(slot.opens);
  const closes = toMinutes(slot.closes);
  return closes > opens ? closes : closes + DAY_MINUTES;
};

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date `days` after (or before) a `YYYY-MM-DD` date. */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function dayOf(date: string): Day {
  // getUTCDay: 0 is Sunday.
  return DAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7];
}

export interface LocalTime {
  /** `YYYY-MM-DD` on the outlet's calendar. */
  date: string;
  /** `HH:MM` on the outlet's clock. */
  time: string;
  minutes: number;
}

/** What the outlet's calendar and clock show at an instant. */
export function localTime(instant: Date, timeZone: string): LocalTime {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const part = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? '';
  const time = `${part('hour')}:${part('minute')}`;
  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    time,
    minutes: toMinutes(time),
  };
}

/**
 * The business date a bill made at `instant` belongs to. With a business day
 * that starts at 04:00, a bill at 01:30 on the 5th belongs to the 4th.
 */
export function businessDate(
  instant: Date,
  timeZone: string,
  dayStart: string,
): string {
  const local = localTime(instant, timeZone);
  return local.minutes < toMinutes(dayStart)
    ? shiftDate(local.date, -1)
    : local.date;
}

/** The instant at which an outlet's clock shows `date` `time`. */
export function instantOf(date: string, time: string, timeZone: string): Date {
  // Read the wall clock as if it were UTC, then correct by what the zone
  // shows at that moment. Twice, so a change of offset near it is handled.
  const wanted = Date.parse(`${date}T${time}:00Z`);
  let guess = wanted;
  for (let i = 0; i < 2; i++) {
    const shown = localTime(new Date(guess), timeZone);
    guess += wanted - Date.parse(`${shown.date}T${shown.time}:00Z`);
  }
  return new Date(guess);
}

/** When the business day that is running at `instant` ends. */
export function businessDayEnd(
  instant: Date,
  timeZone: string,
  dayStart: string,
): Date {
  const today = businessDate(instant, timeZone, dayStart);
  return instantOf(shiftDate(today, 1), dayStart, timeZone);
}

/** True when a clock time is inside served hours; `to` not after `from` runs past midnight. */
export function withinHours(time: string, from: string, to: string): boolean {
  const t = toMinutes(time);
  const start = toMinutes(from);
  const end = toMinutes(to);
  return end > start ? t >= start && t < end : t >= start || t < end;
}

/** Slots in the order they happen. */
export const sortSlots = (slots: Slot[]): Slot[] =>
  [...slots].sort((a, b) => toMinutes(a.opens) - toMinutes(b.opens));

/** True when two slots of the same day cover the same minute. */
export function slotsOverlap(slots: Slot[]): boolean {
  const sorted = sortSlots(slots);
  for (let i = 1; i < sorted.length; i++) {
    if (toMinutes(sorted[i].opens) < endOf(sorted[i - 1])) return true;
  }
  // A slot that runs past midnight must also end before the day's first slot began.
  if (sorted.length > 1) {
    const last = sorted[sorted.length - 1];
    if (endOf(last) - DAY_MINUTES > toMinutes(sorted[0].opens)) return true;
  }
  return false;
}

/** The first problem in a weekly schedule, or nothing when it is consistent. */
export function weeklyProblem(
  weekly: WeeklyHours,
): { day: Day; message: string } | undefined {
  for (const [index, day] of DAYS.entries()) {
    const slots = weekly[day];
    if (slotsOverlap(slots)) {
      return { day, message: 'Two time slots on this day overlap.' };
    }
    const spill = Math.max(0, ...slots.map((s) => endOf(s) - DAY_MINUTES));
    const next = DAYS[(index + 1) % 7];
    if (spill > 0 && weekly[next].some((s) => toMinutes(s.opens) < spill)) {
      return {
        day,
        message: `The slot that ends after midnight overlaps the first slot of ${next[0].toUpperCase()}${next.slice(1)}.`,
      };
    }
  }
  return undefined;
}

export interface OpenStatus {
  /** False when no hours were ever set; the outlet then counts as always open. */
  hoursSet: boolean;
  open: boolean;
  /** When the current slot ends, outlet time. */
  closesAt: string | null;
  /** When the outlet next opens, if that is within a week. */
  opensAt: { date: string; time: string } | null;
}

/**
 * Whether an outlet is open at an instant. A special day replaces the weekly
 * hours of its date, including a slot of that date that runs past midnight.
 */
export function openStatus(
  instant: Date,
  timeZone: string,
  weekly: WeeklyHours | null,
  specialDays: ReadonlyMap<string, Slot[]>,
): OpenStatus {
  if (!weekly) {
    return { hoursSet: false, open: true, closesAt: null, opensAt: null };
  }
  const now = localTime(instant, timeZone);
  const slotsOn = (date: string) =>
    sortSlots(specialDays.get(date) ?? weekly[dayOf(date)]);

  // Still inside a slot that started yesterday and runs past midnight.
  for (const slot of slotsOn(shiftDate(now.date, -1))) {
    if (endOf(slot) - DAY_MINUTES > now.minutes) {
      return {
        hoursSet: true,
        open: true,
        closesAt: slot.closes,
        opensAt: null,
      };
    }
  }
  for (const slot of slotsOn(now.date)) {
    if (toMinutes(slot.opens) <= now.minutes && now.minutes < endOf(slot)) {
      return {
        hoursSet: true,
        open: true,
        closesAt: slot.closes,
        opensAt: null,
      };
    }
  }
  for (let ahead = 0; ahead <= 7; ahead++) {
    const date = shiftDate(now.date, ahead);
    const next = slotsOn(date).find(
      (slot) => ahead > 0 || toMinutes(slot.opens) > now.minutes,
    );
    if (next) {
      return {
        hoursSet: true,
        open: false,
        closesAt: null,
        opensAt: { date, time: next.opens },
      };
    }
  }
  return { hoursSet: true, open: false, closesAt: null, opensAt: null };
}
