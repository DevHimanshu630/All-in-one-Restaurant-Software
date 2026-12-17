"use client";

import { CalendarPlus, Copy, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { RequirePermission } from "@/components/session/require-permission";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { ChoiceCards } from "@/components/ui/form-section";
import { SaveBar } from "@/components/ui/save-bar";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import {
  DAY_LABELS,
  DAYS,
  type Day,
  describeStatus,
  endsNextDay,
  formatDate,
  formatSlot,
  formatTime,
  getHours,
  getOpenStatus,
  type Hours,
  type OpenStatus,
  removeSpecialDay,
  setSpecialDay,
  setWeeklyHours,
  type Slot,
  slotsProblem,
  type SpecialDay,
  STARTER_WEEK,
  type WeeklyHours,
  weeklyProblems,
} from "@/lib/hours";
import type { Outlet } from "@/lib/outlets";
import { OutletHeader, WithOutlet } from "./outlet-tabs";

const MAX_SLOTS = 4;

const timeInput =
  "h-11 w-[7.25rem] rounded-control border border-line bg-surface px-2.5 text-[15px] text-ink hover:border-muted/60 focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand [&::-webkit-calendar-picker-indicator]:hidden";

/** The next slot to offer: an hour after the last one closes, or a normal day when there is none. */
function nextSlot(slots: Slot[]): Slot {
  const last = slots[slots.length - 1];
  if (!last || !/^\d\d:\d\d$/.test(last.closes)) return { opens: "11:00", closes: "23:00" };
  const hour = Math.min(22, Number(last.closes.slice(0, 2)) + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { opens: `${pad(hour)}:00`, closes: `${pad(Math.min(23, hour + 3))}:00` };
}

/** The time slots of one day, each with an opening and a closing time. */
function SlotList({ label, slots, onChange }: { label: string; slots: Slot[]; onChange: (slots: Slot[]) => void }) {
  const update = (index: number, part: keyof Slot, value: string) => onChange(slots.map((slot, i) => (i === index ? { ...slot, [part]: value } : slot)));
  return (
    <div className="space-y-2">
      {slots.map((slot, index) => (
        <div key={index} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <input
            type="time"
            aria-label={`${label}, slot ${index + 1}, opens`}
            value={slot.opens}
            onChange={(e) => update(index, "opens", e.target.value)}
            className={timeInput}
          />
          <span className="text-sm text-muted">to</span>
          <input
            type="time"
            aria-label={`${label}, slot ${index + 1}, closes`}
            value={slot.closes}
            onChange={(e) => update(index, "closes", e.target.value)}
            className={timeInput}
          />
          <button
            type="button"
            aria-label={`Remove slot ${index + 1} on ${label}`}
            onClick={() => onChange(slots.filter((_, i) => i !== index))}
            className="flex size-10 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-danger focus-visible:outline-2 focus-visible:outline-brand"
          >
            <Trash2 aria-hidden className="size-4" />
          </button>
          {endsNextDay(slot) && <span className="basis-full text-xs text-muted sm:basis-auto">Ends the next day</span>}
        </div>
      ))}
      {slots.length < MAX_SLOTS && (
        <button
          type="button"
          onClick={() => onChange([...slots, nextSlot(slots)])}
          className="inline-flex h-9 items-center gap-1.5 rounded-control px-2 text-sm font-medium text-brand hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Plus aria-hidden className="size-4" />
          {slots.length === 0 ? "Add hours" : "Add another slot"}
        </button>
      )}
    </div>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
        checked ? "bg-brand" : "bg-line",
      )}
    >
      <span aria-hidden className={cn("absolute left-0.5 top-0.5 size-5 rounded-full bg-surface shadow transition-transform", checked && "translate-x-5")} />
    </button>
  );
}

function DayRow({
  day,
  slots,
  problem,
  onChange,
  onCopy,
}: {
  day: Day;
  slots: Slot[];
  problem?: string;
  onChange: (slots: Slot[]) => void;
  onCopy: () => void;
}) {
  const open = slots.length > 0;
  return (
    <li className="grid gap-3 px-5 py-4 sm:grid-cols-[11rem_minmax(0,1fr)_auto] sm:items-start lg:px-6">
      <div className="flex items-center gap-3 sm:pt-2.5">
        <Switch checked={open} onChange={(next) => onChange(next ? [{ opens: "11:00", closes: "23:00" }] : [])} label={`${DAY_LABELS[day]} open`} />
        <span className="text-[15px] font-medium text-ink">{DAY_LABELS[day]}</span>
      </div>
      <div>
        {open ? <SlotList label={DAY_LABELS[day]} slots={slots} onChange={onChange} /> : <p className="text-sm text-muted sm:pt-2.5">Closed all day</p>}
        {problem && (
          <p role="alert" className="mt-1.5 text-sm text-danger">
            {problem}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onCopy}
        className="inline-flex h-9 items-center gap-1.5 justify-self-start rounded-control px-2 text-sm text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand sm:mt-1"
      >
        <Copy aria-hidden className="size-4" />
        Copy to all days
      </button>
    </li>
  );
}

function SpecialDayDialog({ outletId, today, taken, onClose, onSaved }: { outletId: string; today: string; taken: string[]; onClose: () => void; onSaved: (day: SpecialDay) => void }) {
  const [date, setDate] = useState("");
  const [kind, setKind] = useState<"closed" | "hours">("closed");
  const [slots, setSlots] = useState<Slot[]>([{ opens: "11:00", closes: "16:00" }]);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ date?: string; slots?: string; note?: string }>({});
  const [alert, setAlert] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: typeof errors = {};
    if (!date) problems.date = "Choose a date.";
    else if (date < today) problems.date = "Choose today or a later date.";
    if (kind === "hours") problems.slots = slots.length === 0 ? "Add the hours for this date, or choose Closed." : slotsProblem(slots);
    setErrors(problems);
    setAlert(undefined);
    if (problems.date || problems.slots) return;
    setSaving(true);
    try {
      onSaved(await setSpecialDay(outletId, date, { slots: kind === "closed" ? [] : slots, note }));
    } catch (e) {
      const { fields, message } = readFormError(e);
      setErrors({ date: fields.date, slots: fields.slots, note: fields.note });
      setAlert(message);
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title="Add a special day" description="A holiday, or a date with different hours. It replaces the weekly hours on that date only.">
      <form onSubmit={onSubmit} noValidate className="space-y-4 pb-5">
        {alert && <FormAlert message={alert} />}
        <TextField
          label="Date"
          name="date"
          type="date"
          min={today}
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setErrors((v) => ({ ...v, date: undefined }));
          }}
          error={errors.date}
          hint={taken.includes(date) ? "This date already has special hours. Saving replaces them." : undefined}
        />
        <ChoiceCards
          legend="On this date the outlet is"
          name="kind"
          value={kind}
          onChange={setKind}
          options={[
            { value: "closed", label: "Closed all day", description: "No orders are expected." },
            { value: "hours", label: "Open at different hours", description: "For example a half day." },
          ]}
        />
        {kind === "hours" && (
          <div>
            <p className="mb-1.5 text-sm font-medium text-ink">Hours on this date</p>
            <SlotList
              label="Special day"
              slots={slots}
              onChange={(next) => {
                setSlots(next);
                setErrors((v) => ({ ...v, slots: undefined }));
              }}
            />
            {errors.slots && (
              <p role="alert" className="mt-1.5 text-sm text-danger">
                {errors.slots}
              </p>
            )}
          </div>
        )}
        <TextField label="Note" optional name="note" autoComplete="off" maxLength={100} placeholder="For example: Diwali" value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {saving ? "Saving" : "Save special day"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const copyWeek = (weekly: WeeklyHours): WeeklyHours => Object.fromEntries(DAYS.map((day) => [day, weekly[day].map((slot) => ({ ...slot }))])) as WeeklyHours;

function HoursEditor({ outlet }: { outlet: Outlet }) {
  const [hours, setHours] = useState<Hours>();
  const [status, setStatus] = useState<OpenStatus>();
  const [failed, setFailed] = useState(false);
  const [weekly, setWeekly] = useState<WeeklyHours>(STARTER_WEEK);
  const [saved, setSaved] = useState<WeeklyHours | null>(null);
  const [problems, setProblems] = useState<Partial<Record<Day, string>>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [notice, setNotice] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string>();

  const loadStatus = () => getOpenStatus(outlet.id).then(setStatus, () => undefined);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([getHours(outlet.id, controller.signal), getOpenStatus(outlet.id, controller.signal)])
      .then(([loaded, openStatus]) => {
        setHours(loaded);
        setStatus(openStatus);
        // The server may return the days in another order; compare like with like.
        setSaved(loaded.weekly ? copyWeek(loaded.weekly) : null);
        setWeekly(copyWeek(loaded.weekly ?? STARTER_WEEK));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [outlet.id]);

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The opening hours could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!hours || !status) return <Spinner label="Loading" />;

  const neverSet = saved === null;
  const dirty = neverSet || JSON.stringify(weekly) !== JSON.stringify(saved);

  const change = (day: Day, slots: Slot[]) => {
    setWeekly((w) => ({ ...w, [day]: slots }));
    setProblems((p) => ({ ...p, [day]: undefined }));
    setAlert(undefined);
    setNotice(undefined);
  };
  const copyToAll = (day: Day) => {
    setWeekly((w) => Object.fromEntries(DAYS.map((d) => [d, w[day].map((slot) => ({ ...slot }))])) as WeeklyHours);
    setProblems({});
    setAlert(undefined);
    setNotice(`${DAY_LABELS[day]}'s hours are copied to every day. Save to keep them.`);
  };

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const found = weeklyProblems(weekly);
    setProblems(found);
    setAlert(undefined);
    setNotice(undefined);
    if (Object.keys(found).length > 0) {
      setAlert({ message: "Some days need your attention. They are marked below." });
      return;
    }
    setSaving(true);
    try {
      const next = await setWeeklyHours(outlet.id, weekly);
      setHours(next);
      setSaved(next.weekly ? copyWeek(next.weekly) : null);
      if (next.weekly) setWeekly(copyWeek(next.weekly));
      setNotice("Opening hours saved.");
      void loadStatus();
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      const byDay: Partial<Record<Day, string>> = {};
      for (const day of DAYS) if (fields[`weekly.${day}`]) byDay[day] = fields[`weekly.${day}`];
      setProblems(byDay);
      setAlert({ message: message ?? "Some days need your attention. They are marked below.", requestId });
    } finally {
      setSaving(false);
    }
  }

  async function remove(date: string) {
    setRemoving(date);
    try {
      await removeSpecialDay(outlet.id, date);
      setHours((h) => h && { ...h, specialDays: h.specialDays.filter((d) => d.date !== date) });
      void loadStatus();
    } catch {
      setAlert({ message: "The special day could not be removed. Please try again." });
    } finally {
      setRemoving(undefined);
    }
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-line bg-surface px-5 py-3.5 text-sm">
        <Badge tone={!status.hoursSet ? "neutral" : status.open ? "success" : "warning"}>{describeStatus(status)}</Badge>
        <span className="text-muted">
          Outlet time now: {formatTime(status.localTime)} · India Standard Time
        </span>
      </div>

      <form onSubmit={onSubmit} noValidate>
        {alert && (
          <div className="mb-4">
            <FormAlert {...alert} />
          </div>
        )}

        <section className="rounded-card border border-line bg-surface">
          <div className="border-b border-line px-5 py-4 lg:px-6">
            <h2 className="text-base font-semibold text-ink">Weekly hours</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              {neverSet
                ? "No hours are saved yet, so this outlet counts as always open. Here is a common week to start from: change it and save."
                : "When this outlet takes orders. Add a second slot for a break between lunch and dinner. A closing time after midnight ends the next day."}
            </p>
          </div>
          <ul className="divide-y divide-line">
            {DAYS.map((day) => (
              <DayRow key={day} day={day} slots={weekly[day]} problem={problems[day]} onChange={(slots) => change(day, slots)} onCopy={() => copyToAll(day)} />
            ))}
          </ul>
        </section>

        <section className="mt-4 rounded-card border border-line bg-surface">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4 lg:px-6">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-ink">Special days</h2>
              <p className="mt-1 text-sm text-muted">Holidays and dates with different hours. They are saved as soon as you add them.</p>
            </div>
            <Button variant="secondary" onClick={() => setAdding(true)}>
              <CalendarPlus aria-hidden className="size-4" />
              Add special day
            </Button>
          </div>
          {hours.specialDays.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted lg:px-6">No special days coming up.</p>
          ) : (
            <ul className="divide-y divide-line">
              {hours.specialDays.map((day) => (
                <li key={day.date} className="flex items-center justify-between gap-3 px-5 py-3.5 lg:px-6">
                  <div className="min-w-0">
                    <p className="text-[15px] font-medium text-ink">
                      {formatDate(day.date)}
                      {day.note && <span className="font-normal text-muted"> · {day.note}</span>}
                    </p>
                    <p className="mt-0.5 text-sm text-muted">{day.slots.length === 0 ? "Closed all day" : day.slots.map(formatSlot).join(", ")}</p>
                  </div>
                  <Button variant="ghost" size="sm" loading={removing === day.date} onClick={() => remove(day.date)} aria-label={`Remove special day ${formatDate(day.date)}`}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="mt-4 text-sm text-muted">Outside these hours, billing still works; staff see a notice that the outlet is closed.</p>

        <SaveBar message={notice ?? (dirty ? (neverSet ? "These hours are not saved yet." : "You have changes that are not saved.") : undefined)}>
          <Button variant="secondary" disabled={saving || neverSet || !dirty} onClick={() => saved && (setWeekly(copyWeek(saved)), setProblems({}), setAlert(undefined), setNotice(undefined))}>
            Discard
          </Button>
          <Button type="submit" loading={saving} disabled={!dirty}>
            {saving ? "Saving" : "Save hours"}
          </Button>
        </SaveBar>
      </form>

      {adding && (
        <SpecialDayDialog
          outletId={outlet.id}
          today={status.localDate}
          taken={hours.specialDays.map((d) => d.date)}
          onClose={() => setAdding(false)}
          onSaved={(day) => {
            setHours((h) => h && { ...h, specialDays: [...h.specialDays.filter((d) => d.date !== day.date), day].sort((a, b) => a.date.localeCompare(b.date)) });
            setAdding(false);
            void loadStatus();
          }}
        />
      )}
    </>
  );
}

export function OutletHoursPage() {
  return (
    <RequirePermission permission="restaurant.manage">
      <div className="mx-auto max-w-4xl">
        <WithOutlet>
          {(outlet) => (
            <>
              <OutletHeader outlet={outlet} tab="hours" description="When this outlet is open for orders." />
              <HoursEditor outlet={outlet} />
            </>
          )}
        </WithOutlet>
      </div>
    </RequirePermission>
  );
}
