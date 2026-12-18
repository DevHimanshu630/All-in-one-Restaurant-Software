"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { istDate } from "@/lib/bills";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import type { Channel } from "@/lib/menu";
import { formatInr } from "@/lib/money";
import { getOrderSetup, listOrderHistory, type OrderSetup, type OrderStatus, orderNumber, orderPlace, STATUS_LABELS, STATUS_TONES } from "@/lib/orders";
import { CHANNEL_LABELS } from "@/lib/outlet-menu";

const PAGE_SIZE = 20;
type Range = "today" | "yesterday" | "week" | "all" | "custom";
const RANGES: { value: Exclude<Range, "custom">; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "Last 7 days" },
  { value: "all", label: "All time" },
];
const STATUSES: OrderStatus[] = ["open", "confirmed", "preparing", "ready", "served", "completed", "cancelled", "merged"];
const datesOf = (range: Exclude<Range, "custom">) => (range === "today" ? { from: istDate(), to: istDate() } : range === "yesterday" ? { from: istDate(-1), to: istDate(-1) } : range === "week" ? { from: istDate(-6), to: istDate() } : { from: "", to: "" });

function History({ outletId, outletName }: { outletId: string; outletName: string }) {
  const [range, setRange] = useState<Range>("today");
  const [dates, setDates] = useState(() => datesOf("today"));
  const [status, setStatus] = useState<OrderStatus | "">("");
  const [type, setType] = useState<Channel | "">("");
  const [staffId, setStaffId] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Awaited<ReturnType<typeof listOrderHistory>>>();
  const [failed, setFailed] = useState(false);
  const [setup, setSetup] = useState<OrderSetup>();

  useEffect(() => {
    const controller = new AbortController();
    getOrderSetup(outletId, controller.signal)
      .then(setSetup)
      .catch(() => undefined);
    return () => controller.abort();
  }, [outletId]);

  // The search is sent a moment after typing stops, not on every key.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const dateProblem = dates.from && dates.to && dates.from > dates.to ? "The end date is before the start date." : undefined;
  useEffect(() => {
    if (dateProblem) return;
    const controller = new AbortController();
    listOrderHistory(outletId, { from: dates.from || undefined, to: dates.to || undefined, status: status || undefined, orderType: type || undefined, staffId: staffId || undefined, q: query, page, pageSize: PAGE_SIZE }, controller.signal)
      .then((loaded) => {
        setResult(loaded);
        setFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [outletId, dates, status, type, staffId, query, page, dateProblem]);

  const change = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setPage(1);
  };
  const filtered = status !== "" || type !== "" || staffId !== "" || search !== "" || range !== "today";
  function clearAll() {
    setRange("today");
    setDates(datesOf("today"));
    setStatus("");
    setType("");
    setStaffId("");
    setSearch("");
    setPage(1);
  }
  const rows = result?.data ?? [];
  const meta = result?.meta;
  const first = meta ? (meta.page - 1) * meta.pageSize + 1 : 0;

  return (
    <>
      <div className="mb-4 space-y-3 rounded-card border border-line bg-surface p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <label className="flex h-11 w-full items-center gap-2 rounded-control border border-line bg-surface px-3 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand lg:max-w-sm">
            <Search aria-hidden className="size-4 shrink-0 text-muted" />
            <span className="sr-only">Search orders</span>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Order number, customer, mobile or table" autoComplete="off" className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted/70" />
          </label>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Period">
            {RANGES.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={range === option.value}
                onClick={() => {
                  setRange(option.value);
                  setDates(datesOf(option.value));
                  setPage(1);
                }}
                className={cn("h-9 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", range === option.value ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}
              >
                {option.label}
              </button>
            ))}
            {filtered && (
              <button type="button" onClick={clearAll} className="h-9 rounded px-2 text-sm font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                Clear all
              </button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <TextField label="From" type="date" value={dates.from} max={dates.to || undefined} onChange={(e) => (setRange("custom"), change(setDates)({ ...dates, from: e.target.value }))} />
          <TextField label="To" type="date" value={dates.to} min={dates.from || undefined} onChange={(e) => (setRange("custom"), change(setDates)({ ...dates, to: e.target.value }))} error={dateProblem} />
          <SelectField label="Status" value={status} onChange={(e) => change(setStatus)(e.target.value as OrderStatus | "")}>
            <option value="">Any status</option>
            {STATUSES.map((option) => (
              <option key={option} value={option}>
                {STATUS_LABELS[option]}
              </option>
            ))}
          </SelectField>
          <SelectField label="Kind" value={type} onChange={(e) => change(setType)(e.target.value as Channel | "")}>
            <option value="">Any kind</option>
            {(["dine_in", "takeaway", "delivery"] as const).map((option) => (
              <option key={option} value={option}>
                {CHANNEL_LABELS[option]}
              </option>
            ))}
          </SelectField>
          <SelectField label="Staff" className="col-span-2 lg:col-span-1" value={staffId} onChange={(e) => change(setStaffId)(e.target.value)}>
            <option value="">Everyone</option>
            {(setup?.waiters ?? []).map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </SelectField>
        </div>
      </div>

      {failed ? (
        <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">The orders could not be loaded. Please try again.</p>
        </div>
      ) : !result ? (
        <Spinner label="Loading" />
      ) : rows.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <p className="font-medium text-ink">{filtered ? "No orders found" : `No orders at ${outletName} today`}</p>
          <p className="mt-1 text-sm text-muted">{filtered ? "Try another period, or clear a filter." : "Orders appear here as soon as they are taken."}</p>
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-card border border-line bg-surface">
            <table className="hidden w-full text-left text-sm md:table">
              <thead className="border-b border-line bg-canvas/60 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Order</th>
                  <th scope="col" className="px-4 py-3 font-medium">When</th>
                  <th scope="col" className="px-4 py-3 font-medium">For</th>
                  <th scope="col" className="px-4 py-3 font-medium">Taken by</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Total</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row) => (
                  <tr key={row.id} className="hover:bg-canvas/50">
                    <td className="px-4 py-3">
                      <Link href={`/orders/order?id=${row.id}`} className="font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                        {orderNumber(row)}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted">{whenText(row.createdAt)}</td>
                    <td className="px-4 py-3 text-ink">
                      {orderPlace(row)}
                      <span className="text-muted">
                        {" "}
                        · {CHANNEL_LABELS[row.orderType]} · {row.itemCount} {row.itemCount === 1 ? "item" : "items"}
                        {row.customerPhone ? ` · ${row.customerPhone}` : ""}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-ink">{row.waiter?.name ?? row.createdByName}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-ink">{formatInr(row.bill && row.bill.status !== "cancelled" ? row.bill.totalPaise : row.totalPaise)}</td>
                    <td className="px-4 py-3">
                      <Badge tone={STATUS_TONES[row.status]}>{STATUS_LABELS[row.status]}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((row) => (
                <li key={row.id}>
                  <Link href={`/orders/order?id=${row.id}`} className="flex items-start justify-between gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:outline-brand">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-brand-strong">
                        {orderNumber(row)} · {orderPlace(row)}
                      </span>
                      <span className="block truncate text-sm text-ink">
                        {CHANNEL_LABELS[row.orderType]} · {row.itemCount} {row.itemCount === 1 ? "item" : "items"}
                      </span>
                      <span className="block text-xs text-muted">
                        {whenText(row.createdAt)} · {row.waiter?.name ?? row.createdByName}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="font-semibold tabular-nums text-ink">{formatInr(row.totalPaise)}</span>
                      <Badge tone={STATUS_TONES[row.status]}>{STATUS_LABELS[row.status]}</Badge>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          {meta && (
            <div className="mt-4 flex items-center justify-between gap-3 text-sm text-muted">
              <p>
                {first}–{first + rows.length - 1} of {meta.total}
              </p>
              <div className="flex gap-2">
                <Button variant="secondary" disabled={meta.page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button variant="secondary" disabled={meta.page >= meta.totalPages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}

function HistoryForOutlet() {
  const { outlet } = useSession();
  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/orders" className="text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
        ← Orders
      </Link>
      <div className="mb-6 mt-2">
        <PageHeader title="Past orders" description={outlet ? `Every order of ${outlet.name}: completed, cancelled and merged ones too. Orders are never deleted.` : "Every order of your outlet."} />
      </div>
      {outlet ? (
        <History key={outlet.id} outletId={outlet.id} outletName={outlet.name} />
      ) : (
        <div className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">You are not assigned to an outlet</p>
        </div>
      )}
    </div>
  );
}

export function OrderHistoryPage() {
  return (
    <RequirePermission permission="orders.manage">
      <HistoryForOutlet />
    </RequirePermission>
  );
}
