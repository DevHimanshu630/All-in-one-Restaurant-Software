"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { SelectField } from "@/components/ui/select-field";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { istDate } from "@/lib/bills";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { duration, getPerformance, listStations, type Performance, type Station, type Timing } from "@/lib/kitchen";
import { KitchenTabs } from "./kitchen-history";

const dayLabel = (date: string) => new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const hourLabel = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "am" : "pm"}`;

function Tile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "danger" }) {
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums", tone === "danger" ? "text-danger" : "text-ink")}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** Rows with a bar for the total time, so the slow ones stand out without reading numbers. */
function TimingTable<T extends Timing>({ caption, first, rows, name }: { caption: string; first: string; rows: T[]; name: (row: T) => string }) {
  const longest = Math.max(1, ...rows.map((row) => row.avgTotalSeconds ?? 0));
  return (
    <section aria-label={caption} className="overflow-hidden rounded-card border border-line bg-surface">
      <h2 className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">{caption}</h2>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted">No finished tickets in this period.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="border-b border-line bg-canvas/60 text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">{first}</th>
                <th scope="col" className="px-4 py-2.5 text-right font-medium">Tickets</th>
                <th scope="col" className="px-4 py-2.5 text-right font-medium">Waiting</th>
                <th scope="col" className="px-4 py-2.5 text-right font-medium">Preparing</th>
                <th scope="col" className="w-2/5 px-4 py-2.5 font-medium">Sent to ready</th>
                <th scope="col" className="px-4 py-2.5 text-right font-medium">Late</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((row) => (
                <tr key={name(row)}>
                  <th scope="row" className="whitespace-nowrap px-4 py-2.5 font-medium text-ink">{name(row)}</th>
                  <td className="px-4 py-2.5 text-right tabular-nums text-ink">{row.tickets}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-muted">{duration(row.avgWaitSeconds)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-muted">{duration(row.avgPrepSeconds)}</td>
                  <td className="px-4 py-2.5">
                    <span className="flex items-center gap-2">
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-canvas">
                        <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.max(2, ((row.avgTotalSeconds ?? 0) / longest) * 100)}%` }} />
                      </span>
                      <span className="w-16 shrink-0 text-right font-medium tabular-nums text-ink">{duration(row.avgTotalSeconds)}</span>
                    </span>
                  </td>
                  <td className={cn("px-4 py-2.5 text-right tabular-nums", row.late > 0 ? "font-semibold text-danger" : "text-muted")}>{row.late}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Timing({ outletId }: { outletId: string }) {
  const [dates, setDates] = useState({ from: istDate(-6), to: istDate() });
  const [stationId, setStationId] = useState("");
  const [stations, setStations] = useState<Station[]>([]);
  const [data, setData] = useState<Performance>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    listStations(outletId, controller.signal)
      .then(setStations)
      .catch(() => undefined);
    return () => controller.abort();
  }, [outletId]);

  const dateProblem = !dates.from || !dates.to ? "Choose both dates." : dates.from > dates.to ? "The end date is before the start date." : undefined;
  useEffect(() => {
    if (dateProblem) return;
    const controller = new AbortController();
    getPerformance(outletId, { ...dates, stationId }, controller.signal)
      .then((loaded) => {
        setData(loaded);
        setProblem(undefined);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        const read = readFormError(error);
        setProblem(read.fields.from ?? read.message ?? "The report could not be loaded.");
      });
    return () => controller.abort();
  }, [outletId, dates, stationId, dateProblem]);

  const summary = data?.summary;
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 rounded-card border border-line bg-surface p-4 lg:grid-cols-4">
        <TextField label="From" type="date" value={dates.from} max={dates.to || undefined} onChange={(e) => setDates({ ...dates, from: e.target.value })} />
        <TextField label="To" type="date" value={dates.to} min={dates.from || undefined} error={dateProblem ?? problem} onChange={(e) => setDates({ ...dates, to: e.target.value })} />
        <SelectField label="Station" className="col-span-2 lg:col-span-1" value={stationId} onChange={(e) => setStationId(e.target.value)}>
          <option value="">All stations</option>
          {stations.map((station) => (
            <option key={station.id} value={station.id}>
              {station.name}
            </option>
          ))}
        </SelectField>
      </div>
      {!data || !summary ? (
        problem ? null : (
          <Spinner label="Loading" />
        )
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Tile label="Tickets finished" value={String(summary.tickets)} hint="Cancelled ones are not counted" />
            <Tile label="Waiting" value={duration(summary.avgWaitSeconds)} hint="Sent until cooking started" />
            <Tile label="Preparing" value={duration(summary.avgPrepSeconds)} hint="Cooking started until ready" />
            <Tile label="Sent to ready" value={duration(summary.avgTotalSeconds)} hint="What the guest waits for" />
            <Tile label="Late" value={String(summary.late)} hint="Took longer than the target" tone={summary.late > 0 ? "danger" : undefined} />
          </div>
          {!stationId && <TimingTable caption="By station" first="Station" rows={data.byStation} name={(row) => row.name} />}
          <TimingTable caption="By hour of the day" first="Hour" rows={data.byHour} name={(row) => hourLabel(row.hour)} />
          <TimingTable caption="By day" first="Day" rows={data.byDay} name={(row) => dayLabel(row.date)} />
          <section aria-label="Late tickets" className="overflow-hidden rounded-card border border-line bg-surface">
            <h2 className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">Tickets that took longer than their target</h2>
            {data.lateTickets.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-muted">None in this period.</p>
            ) : (
              <ul className="divide-y divide-line">
                {data.lateTickets.map((ticket) => (
                  <li key={ticket.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-0">
                      <span className="font-medium text-ink">
                        KOT #{ticket.number} · Order #{ticket.orderNumber}
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {whenText(ticket.createdAt)} · {ticket.station}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="font-semibold tabular-nums text-danger">{duration(ticket.totalSeconds)}</span>
                      <span className="block text-xs text-muted">target {ticket.targetMinutes} min</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function ForOutlet() {
  const { outlet } = useSession();
  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/kitchen" className="text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
        ← Kitchen screen
      </Link>
      <div className="mb-4 mt-2">
        <PageHeader title="Preparation time" description={outlet ? `How long the kitchen of ${outlet.name} takes, and where it is slow.` : "How long the kitchen takes."} />
      </div>
      <KitchenTabs current="timing" />
      {outlet ? (
        <Timing key={outlet.id} outletId={outlet.id} />
      ) : (
        <div className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">You are not assigned to an outlet</p>
        </div>
      )}
    </div>
  );
}

export function KitchenTimingPage() {
  return (
    <RequirePermission permission="reports.view">
      <ForOutlet />
    </RequirePermission>
  );
}
