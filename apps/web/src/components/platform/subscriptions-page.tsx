"use client";

import { CalendarClock, CircleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { formatInr } from "@/lib/money";
import { formatDay, indiaToday } from "@/lib/platform";
import { defaultRange, getRenewals, getStats, getStatsList, type StatsKind, type SubscriptionStats } from "@/lib/platform-billing";
import { CYCLE_WORDS, formatDate, STATUS_WORDS, type SubscriptionStatus } from "@/lib/subscription";
import { NeedsPlatformPermission, usePlatform } from "./platform-shell";
import { control, Empty, Failed, LoadingRows, Panel, th, useLoad } from "./shared";

const STATUS_ORDER: SubscriptionStatus[] = ["trial", "active", "grace", "restricted", "pending", "cancelled"];
const STATUS_HINT: Record<SubscriptionStatus, string> = {
  trial: "Trying RMS for free",
  active: "Paid and working",
  grace: "Renewal not paid, still working",
  restricted: "Read-only until they pay",
  pending: "Signed up, not paid yet",
  cancelled: "Ended their subscription",
};

type Series = "trialsStarted" | "newPaying" | "cancellations";
const SERIES: { value: Series; label: string; unit: string }[] = [
  { value: "newPaying", label: "New paying restaurants", unit: "started paying" },
  { value: "trialsStarted", label: "Trials started", unit: "trials started" },
  { value: "cancellations", label: "Cancellations", unit: "cancelled" },
];

/** Every day of the range, with zeros where nothing happened. */
function fill(stats: SubscriptionStats): SubscriptionStats["daily"] {
  const byDay = new Map(stats.daily.map((d) => [d.day, d]));
  const days: SubscriptionStats["daily"] = [];
  for (let d = new Date(`${stats.from}T00:00:00Z`); d <= new Date(`${stats.to}T00:00:00Z`) && days.length < 400; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.toISOString().slice(0, 10);
    days.push(byDay.get(day) ?? { day, trialsStarted: 0, newPaying: 0, cancellations: 0 });
  }
  return days;
}

/** One measure per day as bars, one colour, with a label on hover and focus and a table behind it. */
function Daily({ stats }: { stats: SubscriptionStats }) {
  const [series, setSeries] = useState<Series>("newPaying");
  const [active, setActive] = useState<number>();
  const [asTable, setAsTable] = useState(false);
  const days = fill(stats);
  const chosen = SERIES.find((s) => s.value === series)!;
  const values = days.map((d) => d[series]);
  const top = Math.max(4, ...values);
  const shown = active === undefined ? undefined : days[active];
  const every = days.length <= 14 ? 2 : days.length <= 45 ? 7 : Math.ceil(days.length / 6);
  return (
    <Panel className="p-5">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
          Per day
          <select value={series} onChange={(e) => setSeries(e.target.value as Series)} className={`${control} w-64 max-w-full`}>
            {SERIES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => setAsTable((v) => !v)} className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
          {asTable ? "Show as a chart" : "Show as a table"}
        </button>
      </div>
      <p className="mb-3 text-sm text-muted" aria-live="polite">
        {shown ? (
          <>
            <span className="font-medium text-ink">{formatDay(shown.day)}</span>: {shown[series]} {chosen.unit}
          </>
        ) : (
          `${values.reduce((a, b) => a + b, 0)} ${chosen.unit} in ${days.length} ${days.length === 1 ? "day" : "days"}`
        )}
      </p>
      {asTable ? (
        <div className="max-h-64 overflow-y-auto rounded-control border border-line">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-line">
                <th scope="col" className={th}>Day</th>
                <th scope="col" className={`${th} text-right`}>{chosen.label}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {[...days].reverse().map((d) => (
                <tr key={d.day}>
                  <td className="px-4 py-2 text-ink">{formatDay(d.day)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-ink">{d[series]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-2">
          <div aria-hidden className="flex h-40 w-7 shrink-0 flex-col justify-between text-right text-xs tabular-nums text-muted">
            <span>{top}</span>
            <span>{top / 2}</span>
            <span>0</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-40 border-b border-line" onMouseLeave={() => setActive(undefined)}>
              <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 border-t border-line/70" />
              <div aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-line/70" />
              <ul className="absolute inset-0 flex items-end gap-0.5" aria-label={`${chosen.label} per day`}>
                {days.map((d, i) => (
                  <li key={d.day} className="flex h-full min-w-0 flex-1 items-end">
                    <button
                      type="button"
                      aria-label={`${formatDay(d.day)}: ${d[series]} ${chosen.unit}`}
                      onMouseEnter={() => setActive(i)}
                      onFocus={() => setActive(i)}
                      onBlur={() => setActive(undefined)}
                      className="group flex h-full w-full items-end focus-visible:outline-none"
                    >
                      <span
                        style={{ height: d[series] === 0 ? "2px" : `max(4px, ${(d[series] / top) * 100}%)` }}
                        className={cn(
                          "w-full rounded-t transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-brand",
                          d[series] === 0 ? "bg-line" : active === i ? "bg-brand-strong" : "bg-brand",
                        )}
                      />
                    </button>
                  </li>
                ))}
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
    </Panel>
  );
}

function ListDialog({ kind, title, from, to, onClose }: { kind: StatsKind; title: string; from: string; to: string; onClose: () => void }) {
  const { load, reload } = useLoad((signal) => getStatsList(kind, from, to, signal), [kind, from, to]);
  return (
    <Dialog open onClose={onClose} size="lg" title={title} description={`${formatDay(from)} to ${formatDay(to)}`} footer={<Button onClick={onClose}>Close</Button>}>
      {load.phase === "loading" && <LoadingRows rows={3} />}
      {load.phase === "failed" && <Failed what="The list" message={load.message} onRetry={reload} />}
      {load.phase === "loaded" && load.data.length === 0 && <p className="py-6 text-center text-sm text-muted">None in this period.</p>}
      {load.phase === "loaded" && load.data.length > 0 && (
        <ul className="divide-y divide-line rounded-control border border-line">
          {load.data.map((row, i) => (
            <li key={`${row.id}-${i}`} className="px-3 py-2.5">
              <Link href={`/platform/restaurants/view?id=${row.id}`} className="text-sm font-medium text-ink hover:text-brand-strong hover:underline">
                {row.name}
              </Link>
              <p className="text-sm text-muted">
                {[row.plan, formatDate(row.at)].filter(Boolean).join(" · ")}
                {row.reason ? ` · “${row.reason}”` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function Numbers() {
  const [range, setRange] = useState(() => defaultRange(indiaToday(), 0));
  const problem = range.from > range.to ? "The start date is after the end date." : undefined;
  const { load, reload, latest } = useLoad((signal) => (problem ? new Promise<never>(() => undefined) : getStats(range.from, range.to, signal)), [range.from, range.to, problem]);
  const [list, setList] = useState<{ kind: StatsKind; title: string }>();
  const stats = latest;

  const figure = (label: string, value: number | string, hint: string, kind?: StatsKind) => {
    const body = (
      <>
        <span className="block text-sm text-muted">{label}</span>
        <span className="mt-1 block text-2xl font-semibold tabular-nums tracking-tight text-ink">{value}</span>
        <span className="mt-0.5 block text-sm text-muted">{hint}</span>
      </>
    );
    return kind ? (
      <button key={label} type="button" onClick={() => setList({ kind, title: label })} className="rounded-card border border-line bg-surface p-4 text-left transition-colors hover:border-brand focus-visible:outline-2 focus-visible:outline-brand">
        {body}
      </button>
    ) : (
      <div key={label} className="rounded-card border border-line bg-surface p-4">
        {body}
      </div>
    );
  };

  return (
    <>
      <h2 className="mb-3 text-sm font-semibold text-ink">Where every restaurant stands today</h2>
      {!stats && load.phase === "loading" && <div aria-busy aria-label="Loading" className="h-28 animate-pulse rounded-card border border-line bg-surface" />}
      {!stats && load.phase === "failed" && (
        <Panel>
          <Failed what="The numbers" message={load.message} onRetry={reload} />
        </Panel>
      )}
      {stats && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {STATUS_ORDER.map((status) => (
              <Link
                key={status}
                href={`/platform/restaurants?subscription=${status}`}
                className="rounded-card border border-line bg-surface p-4 transition-colors hover:border-brand focus-visible:outline-2 focus-visible:outline-brand"
              >
                <span className="block text-sm text-muted">{STATUS_WORDS[status].label}</span>
                <span className="mt-1 block text-2xl font-semibold tabular-nums tracking-tight text-ink">{stats.byStatus[status]}</span>
                <span className="mt-0.5 block text-xs text-muted">{STATUS_HINT[status]}</span>
              </Link>
            ))}
          </div>

          <h2 className="mb-3 mt-6 text-sm font-semibold text-ink">By plan</h2>
          <Panel>
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-line">
                  <th scope="col" className={th}>Plan</th>
                  <th scope="col" className={`${th} text-right`}>Restaurants</th>
                  <th scope="col" className={`${th} text-right`}>Paying</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {stats.byPlan.map((plan) => (
                  <tr key={plan.code}>
                    <td className="px-4 py-3 text-sm">
                      <Link href={`/platform/restaurants?plan=${plan.code}`} className="font-medium text-ink hover:text-brand-strong hover:underline">
                        {plan.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-right text-sm tabular-nums text-ink">{plan.restaurants}</td>
                    <td className="px-4 py-3 text-right text-sm tabular-nums text-ink">{plan.paying}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          <div className="mb-3 mt-8 flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-sm font-semibold text-ink">What happened between two dates</h2>
            <div className="flex gap-3">
              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
                From
                <input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} className={control} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
                To
                <input type="date" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} className={control} />
              </label>
            </div>
          </div>
          {problem && (
            <p role="alert" className="mb-3 text-sm text-danger">
              {problem}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            {figure("Trials started", stats.period.trialsStarted, "New sign-ups", "trials")}
            {figure(
              "Trial conversion",
              stats.period.trialConversionPercent === null ? "—" : `${stats.period.trialConversionPercent}%`,
              "Of these trials, the share that has paid",
            )}
            {figure("New paying", stats.period.newPaying, "Paid for the first time, or again", "new_paying")}
            {figure("Upgrades", stats.period.upgrades, "Moved to a higher plan", "upgrades")}
            {figure("Downgrades", stats.period.downgrades, "Renewed on a lower plan", "downgrades")}
            {figure(
              "Cancellations",
              stats.period.cancellations,
              stats.period.churnPercent === null ? "No paying restaurants before" : `${stats.period.churnPercent}% of those paying at the start`,
              "cancellations",
            )}
          </div>
          <div className="mt-4">
            <Daily stats={stats} />
          </div>
          <p className="mt-3 text-sm text-muted">
            Days are days in India. Subscription facts only: nothing about what a restaurant sells. Select a number to see the restaurants behind it.
          </p>
        </>
      )}
      {list && <ListDialog kind={list.kind} title={list.title} from={range.from} to={range.to} onClose={() => setList(undefined)} />}
    </>
  );
}

function Renewals() {
  const [days, setDays] = useState(30);
  const { load, reload } = useLoad((signal) => getRenewals(days, signal), [days]);
  if (load.phase === "loading") return <Panel><LoadingRows /></Panel>;
  if (load.phase === "failed") return <Panel><Failed what="The renewals" message={load.message} onRetry={reload} /></Panel>;
  const { upcoming, failed } = load.data;
  return (
    <>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
        <CircleAlert aria-hidden className="size-4 text-danger" />
        Renewals not paid ({failed.length})
      </h2>
      <Panel>
        {failed.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted">Every renewal is paid.</p>
        ) : (
          <ul className="divide-y divide-line">
            {failed.map((row) => (
              <li key={row.id} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <Link href={`/platform/restaurants/view?id=${row.id}`} className="text-sm font-medium text-ink hover:text-brand-strong hover:underline">
                    {row.name}
                  </Link>
                  <p className="text-sm text-muted">
                    {row.plan} · due since {formatDate(row.dueSince)}
                    {row.invoice && row.totalPaise !== null ? ` · ${row.invoice}, ${formatInr(row.totalPaise)}` : ""}
                  </p>
                  {row.lastFailure && <p className="text-sm text-danger">Last attempt: {row.lastFailure}</p>}
                </div>
                <Badge tone="danger">{row.status === "grace" ? `Works until ${formatDate(row.graceEndsAt)}` : "Read-only"}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="mb-3 mt-8 flex flex-wrap items-end justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
          <CalendarClock aria-hidden className="size-4 text-muted" />
          Renewals coming up ({upcoming.length})
        </h2>
        <label className="flex items-center gap-2 text-sm text-ink">
          In the next
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={control}>
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
          </select>
        </label>
      </div>
      <Panel>
        {upcoming.length === 0 ? (
          <Empty icon={CalendarClock} title="No renewals in this time" text="Restaurants whose paid period ends soon appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left">
              <thead>
                <tr className="border-b border-line">
                  <th scope="col" className={th}>Restaurant</th>
                  <th scope="col" className={th}>Plan</th>
                  <th scope="col" className={`${th} text-right`}>Price before GST</th>
                  <th scope="col" className={th}>Renews on</th>
                  <th scope="col" className={th}>Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {upcoming.map((row) => (
                  <tr key={row.id}>
                    <td className="px-4 py-3 text-sm">
                      <Link href={`/platform/restaurants/view?id=${row.id}`} className="font-medium text-ink hover:text-brand-strong hover:underline">
                        {row.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-sm text-ink">
                      {row.plan}, {CYCLE_WORDS[row.cycle].label.toLowerCase()}
                    </td>
                    <td className="px-4 py-3 text-right text-sm tabular-nums text-ink">{formatInr(row.pricePaise)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-muted">{formatDate(row.renewsOn)}</td>
                    <td className="px-4 py-3 text-sm text-muted">{row.invoice ?? "Made a week before"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <p className="mt-3 text-sm text-muted">Restaurants pay each renewal themselves and are reminded by email 7, 3 and 1 days before. To record a payment made by transfer, open the restaurant.</p>
    </>
  );
}

function Page() {
  const { can } = usePlatform();
  const numbers = can("reports.view");
  const [tab, setTab] = useState<"numbers" | "renewals">(numbers ? "numbers" : "renewals");
  return (
    <>
      <div className="mb-5">
        <PageHeader title="Subscriptions" description="How subscriptions are growing, and which renewals need attention." />
      </div>
      <div role="tablist" aria-label="View" className="mb-5 flex gap-1 border-b border-line">
        {(
          [
            ["numbers", "Numbers", numbers],
            ["renewals", "Renewals", true],
          ] as const
        )
          .filter(([, , allowed]) => allowed)
          .map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={cn("-mb-px h-10 border-b-2 px-4 text-sm font-medium transition-colors", tab === value ? "border-brand text-brand-strong" : "border-transparent text-muted hover:text-ink")}
            >
              {label}
            </button>
          ))}
      </div>
      {tab === "numbers" ? <Numbers /> : <Renewals />}
    </>
  );
}

export function SubscriptionsPage() {
  return (
    <NeedsPlatformPermission permission={["reports.view", "subscriptions.manage"]}>
      <Page />
    </NeedsPlatformPermission>
  );
}
