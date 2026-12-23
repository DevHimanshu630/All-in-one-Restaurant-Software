"use client";

import { ChartColumn, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { fillDays, formatDay, getUsage, indiaToday, refreshUsage, type UsageReport } from "@/lib/platform";
import { formatDateTime } from "@/lib/staff";
import { NeedsPlatformPermission, usePlatform } from "./platform-shell";
import { StatusBadge } from "./restaurants-page";
import { control, Empty, Failed, messageOf, Panel, th, useLoad } from "./shared";

type Measure = "bills" | "orders" | "activeUsers" | "activeRestaurants";
const MEASURES: { value: Measure; label: string; unit: string }[] = [
  { value: "bills", label: "Bills", unit: "bills" },
  { value: "orders", label: "Orders", unit: "orders" },
  { value: "activeUsers", label: "People signed in", unit: "people" },
  { value: "activeRestaurants", label: "Restaurants in use", unit: "restaurants" },
];

/** A round number at or above the largest value, so the axis reads cleanly. */
function niceTop(max: number): number {
  if (max <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * power >= max) return step * power;
  return 10 * power;
}

/**
 * One measure per day as bars: one colour, one axis. Each bar has a hover and
 * keyboard-focus label, and the same numbers are in the table under "Show as a table".
 */
function DailyChart({ days, measure }: { days: UsageReport["totals"]; measure: (typeof MEASURES)[number] }) {
  const [active, setActive] = useState<number>();
  const [asTable, setAsTable] = useState(false);
  const values = days.map((d) => d[measure.value]);
  const top = niceTop(Math.max(...values, 0));
  const ticks = [top, top / 2, 0];
  const shown = active === undefined ? undefined : days[active];
  // A date under every second bar, or every seventh when there are many.
  const every = days.length <= 14 ? 2 : 7;

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted" aria-live="polite">
          {shown ? (
            <>
              <span className="font-medium text-ink">{formatDay(shown.day)}</span>: {shown[measure.value].toLocaleString("en-IN")} {measure.unit}
            </>
          ) : (
            <>
              {values.reduce((a, b) => a + b, 0).toLocaleString("en-IN")} {measure.unit} in {days.length} days
              {measure.value === "activeUsers" || measure.value === "activeRestaurants" ? " (added up day by day)" : ""}
            </>
          )}
        </p>
        <button type="button" onClick={() => setAsTable((v) => !v)} className="shrink-0 text-sm font-medium text-brand hover:text-brand-strong hover:underline">
          {asTable ? "Show as a chart" : "Show as a table"}
        </button>
      </div>

      {asTable ? (
        <div className="max-h-64 overflow-y-auto rounded-control border border-line">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-line">
                <th scope="col" className={th}>Day</th>
                <th scope="col" className={`${th} text-right`}>{measure.label}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {[...days].reverse().map((d) => (
                <tr key={d.day}>
                  <td className="px-4 py-2 text-ink">{formatDay(d.day)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-ink">{d[measure.value].toLocaleString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-2">
          <div className="flex h-44 w-9 shrink-0 flex-col justify-between text-right text-xs tabular-nums text-muted" aria-hidden>
            {ticks.map((t) => (
              <span key={t} className="-translate-y-1/2 first:translate-y-0 last:translate-y-0">
                {t.toLocaleString("en-IN")}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-44 border-b border-line" onMouseLeave={() => setActive(undefined)}>
              <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 border-t border-line/70" />
              <div aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-line/70" />
              <ul className="absolute inset-0 flex items-end gap-0.5" aria-label={`${measure.label} per day`}>
                {days.map((d, i) => {
                  const value = d[measure.value];
                  return (
                    <li key={d.day} className="flex h-full min-w-0 flex-1 items-end">
                      <button
                        type="button"
                        aria-label={`${formatDay(d.day)}: ${value.toLocaleString("en-IN")} ${measure.unit}`}
                        onMouseEnter={() => setActive(i)}
                        onFocus={() => setActive(i)}
                        onBlur={() => setActive(undefined)}
                        className="group flex h-full w-full items-end focus-visible:outline-none"
                      >
                        <span
                          style={{ height: value === 0 ? "2px" : `max(4px, ${(value / top) * 100}%)` }}
                          className={cn(
                            "w-full rounded-t transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-brand",
                            value === 0 ? "bg-line" : active === i ? "bg-brand-strong" : "bg-brand",
                          )}
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
            <ul aria-hidden className="mt-1.5 flex gap-0.5 text-xs text-muted">
              {days.map((d, i) => (
                <li key={d.day} className="min-w-0 flex-1 text-center">
                  <span className="whitespace-nowrap">{i % every === 0 ? formatDay(d.day) : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

function Usage() {
  const { can } = usePlatform();
  const [days, setDays] = useState(30);
  const [measure, setMeasure] = useState<Measure>("bills");
  const [onlyInactive, setOnlyInactive] = useState(false);
  const [turn, setTurn] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { load, reload } = useLoad((signal) => getUsage(days, signal), [days, turn]);
  const report = load.phase === "loaded" ? load.data : undefined;
  const filled = useMemo(() => (report ? fillDays(report.totals, report.days, indiaToday()) : []), [report]);
  const rows = report ? (onlyInactive ? report.restaurants.filter((r) => r.inactive) : report.restaurants) : [];
  const inactiveCount = report?.restaurants.filter((r) => r.inactive).length ?? 0;
  const detail = can("restaurants.view");

  async function refresh() {
    setRefreshing(true);
    setProblem(undefined);
    try {
      await refreshUsage();
      setTurn((n) => n + 1);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader title="Usage" description="How much the platform and each restaurant is used. Counts only: never what was sold, to whom or for how much." />
        <Button variant="secondary" onClick={() => void refresh()} loading={refreshing} className="shrink-0">
          <RefreshCw aria-hidden className="mr-1.5 size-4" />
          Update now
        </Button>
      </div>
      {problem && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {problem}
        </p>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:flex sm:items-end">
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink sm:w-52">
          Show
          <select value={measure} onChange={(e) => setMeasure(e.target.value as Measure)} className={`${control} w-full`}>
            {MEASURES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink sm:w-40">
          Period
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={`${control} w-full`}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </label>
        {report && (
          <p className="col-span-2 text-sm text-muted sm:ml-auto">
            {report.updatedAt ? `Counted ${formatDateTime(report.updatedAt)}. Updates every hour.` : "Not counted yet. Press Update now."}
          </p>
        )}
      </div>

      {load.phase === "loading" && <div aria-busy aria-label="Loading" className="h-72 animate-pulse rounded-card border border-line bg-surface" />}
      {load.phase === "failed" && (
        <Panel>
          <Failed what="The usage" message={load.message} onRetry={reload} />
        </Panel>
      )}
      {report && (
        <>
          <Panel className="p-5">
            <h2 className="mb-3 text-sm font-semibold text-ink">{MEASURES.find((m) => m.value === measure)!.label} per day, whole platform</h2>
            <DailyChart days={filled} measure={MEASURES.find((m) => m.value === measure)!} />
          </Panel>

          <div className="mb-3 mt-6 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-ink">By restaurant, last {report.days} days</h2>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input type="checkbox" checked={onlyInactive} onChange={(e) => setOnlyInactive(e.target.checked)} className="size-4 rounded border-line accent-brand" />
              Only inactive ({inactiveCount})
            </label>
          </div>
          <Panel>
            {rows.length === 0 ? (
              <Empty
                icon={ChartColumn}
                title={onlyInactive ? "No inactive restaurants" : "No restaurants yet"}
                text={onlyInactive ? `Every restaurant was used in the last ${report.inactiveAfterDays} days.` : "Usage appears here once restaurants sign up."}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left">
                  <thead>
                    <tr className="border-b border-line">
                      <th scope="col" className={th}>Restaurant</th>
                      <th scope="col" className={`${th} text-right`}>Outlets</th>
                      <th scope="col" className={`${th} text-right`}>Most people in a day</th>
                      <th scope="col" className={`${th} text-right`}>Bills</th>
                      <th scope="col" className={`${th} text-right`}>Orders</th>
                      <th scope="col" className={th}>Last active</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-3">
                          <span className="flex flex-wrap items-center gap-2">
                            {detail ? (
                              <Link href={`/platform/restaurants/view?id=${r.id}`} className="text-sm font-medium text-ink hover:text-brand-strong hover:underline">
                                {r.name}
                              </Link>
                            ) : (
                              <span className="text-sm font-medium text-ink">{r.name}</span>
                            )}
                            {r.status !== "active" && <StatusBadge status={r.status} />}
                            {r.inactive && <Badge tone="warning">Inactive</Badge>}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right text-sm tabular-nums text-ink">{r.outlets}</td>
                        <td className="px-4 py-3 text-right text-sm tabular-nums text-ink">{r.peakUsers}</td>
                        <td className="px-4 py-3 text-right text-sm tabular-nums text-ink">{r.bills.toLocaleString("en-IN")}</td>
                        <td className="px-4 py-3 text-right text-sm tabular-nums text-ink">{r.orders.toLocaleString("en-IN")}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm text-muted">{formatDay(r.lastActiveOn)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          <p className="mt-3 text-sm text-muted">
            Inactive means no sign-in, bill or order for {report.inactiveAfterDays} days. Restaurants close to a plan limit are marked here once plans exist.
          </p>
        </>
      )}
    </>
  );
}

export function UsagePage() {
  return (
    <NeedsPlatformPermission permission="usage.view">
      <Usage />
    </NeedsPlatformPermission>
  );
}
