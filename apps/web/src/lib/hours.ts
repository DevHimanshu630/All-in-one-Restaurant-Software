import { api } from "./api";

export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Day = (typeof DAYS)[number];

export const DAY_LABELS: Record<Day, string> = {
  monday: "Monday",
  tuesday: "Tuesday",
  wednesday: "Wednesday",
  thursday: "Thursday",
  friday: "Friday",
  saturday: "Saturday",
  sunday: "Sunday",
};

/** One stretch of opening time, `HH:MM` to `HH:MM`. It ends on the next day when `closes` is not after `opens`. */
export interface Slot {
  opens: string;
  closes: string;
}
export type WeeklyHours = Record<Day, Slot[]>;

export interface SpecialDay {
  date: string;
  slots: Slot[];
  note: string | null;
}

export interface Hours {
  timezone: string;
  businessDayStart: string;
  weekly: WeeklyHours | null;
  specialDays: SpecialDay[];
}

export interface OpenStatus {
  hoursSet: boolean;
  open: boolean;
  closesAt: string | null;
  opensAt: { date: string; time: string } | null;
  localDate: string;
  localTime: string;
  businessDate: string;
}

export const getHours = (outletId: string, signal?: AbortSignal) => api<Hours>(`/outlets/${outletId}/hours`, { signal });

export const setWeeklyHours = (outletId: string, weekly: WeeklyHours | null) =>
  api<Hours>(`/outlets/${outletId}/hours`, { method: "PUT", body: { weekly } });

export const setSpecialDay = (outletId: string, date: string, input: { slots: Slot[]; note: string }) =>
  api<SpecialDay>(`/outlets/${outletId}/special-days/${date}`, { method: "PUT", body: input });

export const removeSpecialDay = (outletId: string, date: string) =>
  api<void>(`/outlets/${outletId}/special-days/${date}`, { method: "DELETE" });

export const getOpenStatus = (outletId: string, signal?: AbortSignal) =>
  api<OpenStatus>(`/outlets/${outletId}/open-status`, { signal });

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MINUTES = 24 * 60;

export const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** True when the slot runs past midnight and ends on the next day. */
export const endsNextDay = (slot: Slot) => TIME.test(slot.opens) && TIME.test(slot.closes) && toMinutes(slot.closes) <= toMinutes(slot.opens);

const endOf = (slot: Slot) => (endsNextDay(slot) ? toMinutes(slot.closes) + DAY_MINUTES : toMinutes(slot.closes));

/** "11:00" → "11:00 am", "00:30" → "12:30 am". */
export function formatTime(time: string): string {
  if (!TIME.test(time)) return time;
  const minutes = toMinutes(time);
  const hour = Math.floor(minutes / 60);
  const suffix = hour < 12 ? "am" : "pm";
  return `${hour % 12 === 0 ? 12 : hour % 12}:${time.slice(3, 5)} ${suffix}`;
}

export const formatSlot = (slot: Slot) => `${formatTime(slot.opens)} – ${formatTime(slot.closes)}${endsNextDay(slot) ? " (next day)" : ""}`;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-25" → "Fri, 25 Dec 2026". Written by hand so every browser shows the same text. */
export function formatDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** What is wrong with one day's slots, or nothing. */
export function slotsProblem(slots: Slot[]): string | undefined {
  if (slots.some((s) => !TIME.test(s.opens) || !TIME.test(s.closes))) return "Enter both the opening and the closing time.";
  const sorted = [...slots].sort((a, b) => toMinutes(a.opens) - toMinutes(b.opens));
  for (let i = 1; i < sorted.length; i++) {
    if (toMinutes(sorted[i].opens) < endOf(sorted[i - 1])) return "Two time slots on this day overlap.";
  }
  if (sorted.length > 1 && endOf(sorted[sorted.length - 1]) - DAY_MINUTES > toMinutes(sorted[0].opens)) {
    return "Two time slots on this day overlap.";
  }
  return undefined;
}

/** Problems in a week of hours, by day. Empty when the week is consistent. */
export function weeklyProblems(weekly: WeeklyHours): Partial<Record<Day, string>> {
  const problems: Partial<Record<Day, string>> = {};
  DAYS.forEach((day, index) => {
    const own = slotsProblem(weekly[day]);
    if (own) {
      problems[day] = own;
      return;
    }
    const spill = Math.max(0, ...weekly[day].map((s) => endOf(s) - DAY_MINUTES));
    const next = DAYS[(index + 1) % 7];
    if (spill > 0 && weekly[next].some((s) => TIME.test(s.opens) && toMinutes(s.opens) < spill)) {
      problems[day] = `The slot that ends after midnight overlaps the first slot of ${DAY_LABELS[next]}.`;
    }
  });
  return problems;
}

/** A sentence for the open-or-closed badge. */
export function describeStatus(status: OpenStatus): string {
  if (!status.hoursSet) return "Hours not set";
  if (status.open) return status.closesAt ? `Open now · closes ${formatTime(status.closesAt)}` : "Open now";
  if (!status.opensAt) return "Closed now";
  const when = status.opensAt.date === status.localDate ? "" : `${formatDate(status.opensAt.date).split(",")[0]} `;
  return `Closed now · opens ${when}${formatTime(status.opensAt.time)}`;
}

/** The week a restaurant most often keeps, offered as a starting point. */
export const STARTER_WEEK: WeeklyHours = Object.fromEntries(DAYS.map((day) => [day, [{ opens: "11:00", closes: "23:00" }]])) as WeeklyHours;
