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
import { type BillHistoryRow, billState, billTitle, type HistoryStatus, istDate, listBillHistory, listCashiers, METHOD_LABELS, type Page, RECEIVED_METHODS, type ReceivedMethod } from "@/lib/bills";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { formatInr } from "@/lib/money";
import { CHANNEL_LABELS } from "@/lib/outlet-menu";

const PAGE_SIZE = 20;
type Range = "today" | "yesterday" | "week" | "all" | "custom";
const RANGES: { value: Exclude<Range, "custom">; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "Last 7 days" },
  { value: "all", label: "All time" },
];
const STATUSES: { value: HistoryStatus; label: string }[] = [
  { value: "paid", label: "Paid" },
  { value: "unpaid", label: "Unpaid" },
  { value: "part_paid", label: "Part paid" },
  { value: "refunded", label: "Refunded" },
  { value: "cancelled", label: "Cancelled" },
  { value: "draft", label: "Open (not issued)" },
];

const datesOf = (range: Exclude<Range, "custom">): { from: string; to: string } => {
  if (range === "today") return { from: istDate(), to: istDate() };
  if (range === "yesterday") return { from: istDate(-1), to: istDate(-1) };
  if (range === "week") return { from: istDate(-6), to: istDate() };
  return { from: "", to: "" };
};

function History({ outletId, outletName }: { outletId: string; outletName: string }) {
  const [range, setRange] = useState<Range>("today");
  const [dates, setDates] = useState(() => datesOf("today"));
  const [status, setStatus] = useState<HistoryStatus | "">("");
  const [method, setMethod] = useState<ReceivedMethod | "">("");
  const [cashierId, setCashierId] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Page<BillHistoryRow>>();
  const [failed, setFailed] = useState<string>();
  const [cashiers, setCashiers] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    listCashiers(outletId, controller.signal)
      .then(setCashiers)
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
    listBillHistory(outletId, { from: dates.from || undefined, to: dates.to || undefined, status: status || undefined, method: method || undefined, cashierId: cashierId || undefined, q: query, page, pageSize: PAGE_SIZE }, controller.signal)
      .then((loaded) => {
        setResult(loaded);
        setFailed(undefined);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed("The bills could not be loaded. Please try again.");
      });
    return () => controller.abort();
  }, [outletId, dates, status, method, cashierId, query, page, dateProblem]);

  const change = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setPage(1);
  };
  const filtered = status !== "" || method !== "" || cashierId !== "" || query !== "" || range !== "today";
  const rows = result?.data ?? [];
  const meta = result?.meta;
  const first = meta ? (meta.page - 1) * meta.pageSize + 1 : 0;

  return (
    <>
      <div className="mb-4 space-y-3 rounded-card border border-line bg-surface p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <label className="flex h-11 w-full items-center gap-2 rounded-control border border-line bg-surface px-3 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand lg:max-w-sm">
            <Search aria-hidden className="size-4 shrink-0 text-muted" />
            <span className="sr-only">Search bills</span>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Bill number, table or customer" autoComplete="off" className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted/70" />
          </label>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Period">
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
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <TextField label="From" type="date" value={dates.from} max={dates.to || undefined} onChange={(e) => (setRange("custom"), change(setDates)({ ...dates, from: e.target.value }))} />
          <TextField label="To" type="date" value={dates.to} min={dates.from || undefined} onChange={(e) => (setRange("custom"), change(setDates)({ ...dates, to: e.target.value }))} error={dateProblem} />
          <SelectField label="Status" value={status} onChange={(e) => change(setStatus)(e.target.value as HistoryStatus | "")}>
            <option value="">Any status</option>
            {STATUSES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <SelectField label="Paid by" value={method} onChange={(e) => change(setMethod)(e.target.value as ReceivedMethod | "")}>
            <option value="">Any method</option>
            {RECEIVED_METHODS.map((option) => (
              <option key={option} value={option}>
                {METHOD_LABELS[option]}
              </option>
            ))}
          </SelectField>
          <SelectField label="Cashier" className="col-span-2 lg:col-span-1" value={cashierId} onChange={(e) => change(setCashierId)(e.target.value)}>
            <option value="">Everyone</option>
            {cashiers.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </SelectField>
        </div>
      </div>

      {failed ? (
        <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">{failed}</p>
        </div>
      ) : !result ? (
        <Spinner label="Loading" />
      ) : rows.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <p className="font-medium text-ink">{filtered ? "No bills match" : `No bills at ${outletName} today`}</p>
          <p className="mt-1 text-sm text-muted">{filtered ? "Try another period, or clear a filter." : "Bills appear here as soon as they are started."}</p>
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-card border border-line bg-surface">
            <table className="hidden w-full text-left text-sm md:table">
              <thead className="border-b border-line bg-canvas/60 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Bill</th>
                  <th scope="col" className="px-4 py-3 font-medium">When</th>
                  <th scope="col" className="px-4 py-3 font-medium">Order</th>
                  <th scope="col" className="px-4 py-3 font-medium">Cashier</th>
                  <th scope="col" className="px-4 py-3 font-medium">Paid by</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Total</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row) => {
                  const state = billState(row);
                  return (
                    <tr key={row.id} className="hover:bg-canvas/50">
                      <td className="px-4 py-3">
                        <Link href={`/pos/bill?id=${row.id}`} className="font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                          {row.invoiceNumber ?? "Not issued"}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted">{whenText(row.at)}</td>
                      <td className="px-4 py-3 text-ink">
                        {billTitle(row)}
                        <span className="text-muted">
                          {row.tableLabel || row.customerName ? ` · ${CHANNEL_LABELS[row.orderType]}` : ""} · {row.itemCount} {row.itemCount === 1 ? "item" : "items"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-ink">{row.cashierName}</td>
                      <td className="px-4 py-3 text-ink">{row.methods.length > 0 ? row.methods.map((m) => METHOD_LABELS[m]).join(" + ") : <span className="text-muted">—</span>}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-ink">
                        {formatInr(row.totalPaise)}
                        {row.refundedPaise > 0 && <span className="block text-xs font-normal text-warning">- {formatInr(row.refundedPaise)} refunded</span>}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={state.tone}>{state.label}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((row) => {
                const state = billState(row);
                return (
                  <li key={row.id}>
                    <Link href={`/pos/bill?id=${row.id}`} className="flex items-start justify-between gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:outline-brand">
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-brand-strong">{row.invoiceNumber ?? "Not issued"}</span>
                        <span className="block truncate text-sm text-ink">
                          {billTitle(row)} · {row.itemCount} {row.itemCount === 1 ? "item" : "items"}
                        </span>
                        <span className="block text-xs text-muted">
                          {whenText(row.at)} · {row.cashierName}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span className="font-semibold tabular-nums text-ink">{formatInr(row.totalPaise)}</span>
                        <Badge tone={state.tone}>{state.label}</Badge>
                      </span>
                    </Link>
                  </li>
                );
              })}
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
      <Link href="/pos" className="text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
        ← POS &amp; Billing
      </Link>
      <div className="mb-6 mt-2">
        <PageHeader title="Billing history" description={outlet ? `Every bill of ${outlet.name}: paid, unpaid, refunded and cancelled. Bills are never deleted.` : "Every bill of your outlet."} />
      </div>
      {outlet ? (
        <History key={outlet.id} outletId={outlet.id} outletName={outlet.name} />
      ) : (
        <div className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">You are not assigned to an outlet</p>
          <p className="mt-1 text-sm text-muted">Ask your manager or the owner to assign you to one.</p>
        </div>
      )}
    </div>
  );
}

export function BillHistoryPage() {
  return (
    <RequirePermission permission="billing.use">
      <HistoryForOutlet />
    </RequirePermission>
  );
}
