"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { usePrint } from "@/components/pos/bill-print";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SelectField } from "@/components/ui/select-field";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { can } from "@/lib/auth";
import { istDate } from "@/lib/bills";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { duration, type KitchenTicket, KOT_STATUS_LABELS, KOT_STATUS_TONES, listKitchenHistory, listStations, liveQuantity, recordTicketPrint, type Station, ticketPlace, ticketSeconds } from "@/lib/kitchen";
import { CHANNEL_LABELS } from "@/lib/outlet-menu";

const PAGE_SIZE = 20;
type Range = "today" | "yesterday" | "week" | "custom";
const RANGES: { value: Exclude<Range, "custom">; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "Last 7 days" },
];
const datesOf = (range: Exclude<Range, "custom">) => (range === "today" ? { from: istDate(), to: istDate() } : range === "yesterday" ? { from: istDate(-1), to: istDate(-1) } : { from: istDate(-6), to: istDate() });

/** The sub-pages of the kitchen, for people who may see more than the live screen. */
export function KitchenTabs({ current }: { current: "history" | "timing" }) {
  const { session } = useSession();
  const tabs = [
    { key: "history", label: "History", href: "/kitchen/history", show: true },
    { key: "timing", label: "Preparation time", href: "/kitchen/timing", show: can(session, "reports.view") },
  ].filter((tab) => tab.show);
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Kitchen records" className="mb-5 border-b border-line">
      <ul className="flex gap-1">
        {tabs.map((tab) => (
          <li key={tab.key}>
            <Link href={tab.href} aria-current={tab.key === current ? "page" : undefined} className={cn("-mb-px flex h-11 items-center border-b-2 px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand", tab.key === current ? "border-brand text-brand-strong" : "border-transparent text-muted hover:text-ink")}>
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function TicketDetail({ ticket, outletName, onClose }: { ticket: KitchenTicket; outletName: string; onClose: () => void }) {
  const { print, host } = usePrint();
  const [printing, setPrinting] = useState(false);
  const steps = [
    { label: "Sent to the kitchen", at: ticket.createdAt, by: ticket.createdByName },
    ...(ticket.accepted ? [{ label: "Accepted", at: ticket.accepted.at, by: ticket.accepted.byName }] : []),
    ...(ticket.preparing ? [{ label: "Preparation started", at: ticket.preparing.at, by: ticket.preparing.byName }] : []),
    ...(ticket.ready ? [{ label: "Ready", at: ticket.ready.at, by: ticket.ready.byName }] : []),
    ...(ticket.served ? [{ label: "Served", at: ticket.served.at, by: ticket.served.byName }] : []),
    ...(ticket.cancelledAt ? [{ label: "Cancelled", at: ticket.cancelledAt, by: "" }] : []),
  ];
  const reprint = async () => {
    setPrinting(true);
    try {
      const { duplicate } = await recordTicketPrint(ticket.id);
      print({ kind: "kot", ticket, paper: "80mm", duplicate, outletName });
    } finally {
      setPrinting(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`KOT #${ticket.number} · ${ticketPlace(ticket)}`}
      description={`Order #${ticket.order.number} · ${CHANNEL_LABELS[ticket.order.orderType]}${ticket.order.waiterName ? ` · ${ticket.order.waiterName}` : ""}`}
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Close
          </Button>
          <Button size="lg" loading={printing} onClick={() => void reprint()}>
            Print a copy
          </Button>
        </>
      }
    >
      <ul aria-label="Items" className="divide-y divide-line rounded-control border border-line">
        {ticket.items.map((item) => (
          <li key={item.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
            <span className="min-w-0">
              <span className={cn("font-medium", item.status === "cancelled" ? "text-danger line-through" : "text-ink")}>
                {item.status === "cancelled" ? item.quantity : liveQuantity(item)} × {item.name}
              </span>
              {item.detail && <span className="block text-muted">{item.detail}</span>}
              {item.note && <span className="block font-medium text-warning">{item.note}</span>}
              {item.cancelledQuantity > 0 && (
                <span className="block text-danger">
                  {item.status === "cancelled" ? "Cancelled" : `${item.cancelledQuantity} cancelled`}
                  {item.cancelReason ? ` · ${item.cancelReason}` : ""}
                </span>
              )}
            </span>
            <span className="shrink-0 text-right text-xs text-muted">
              {item.station?.name}
              <span className="block">
                <Badge tone={KOT_STATUS_TONES[item.status]}>{KOT_STATUS_LABELS[item.status]}</Badge>
              </span>
            </span>
          </li>
        ))}
      </ul>
      <ol aria-label="Steps" className="mt-4 space-y-2">
        {steps.map((step) => (
          <li key={step.label} className="flex justify-between gap-3 text-sm">
            <span className="font-medium text-ink">{step.label}</span>
            <span className="text-right text-muted">
              {whenText(step.at)}
              {step.by ? ` · ${step.by}` : ""}
            </span>
          </li>
        ))}
      </ol>
      {host}
    </Dialog>
  );
}

function History({ outletId, outletName }: { outletId: string; outletName: string }) {
  const [range, setRange] = useState<Range>("today");
  const [dates, setDates] = useState(() => datesOf("today"));
  const [status, setStatus] = useState<"all" | "completed" | "cancelled">("all");
  const [stationId, setStationId] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Awaited<ReturnType<typeof listKitchenHistory>>>();
  const [failed, setFailed] = useState(false);
  const [stations, setStations] = useState<Station[]>([]);
  const [open, setOpen] = useState<KitchenTicket>();

  useEffect(() => {
    const controller = new AbortController();
    listStations(outletId, controller.signal)
      .then(setStations)
      .catch(() => undefined);
    return () => controller.abort();
  }, [outletId]);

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
    listKitchenHistory(outletId, { from: dates.from || undefined, to: dates.to || undefined, status, stationId, q: query, page, pageSize: PAGE_SIZE }, controller.signal)
      .then((loaded) => {
        setResult(loaded);
        setFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [outletId, dates, status, stationId, query, page, dateProblem]);

  const rows = result?.data ?? [];
  const meta = result?.meta;
  const first = meta ? (meta.page - 1) * meta.pageSize + 1 : 0;
  const filtered = status !== "all" || stationId !== "" || search !== "" || range !== "today";

  return (
    <>
      <div className="mb-4 space-y-3 rounded-card border border-line bg-surface p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <label className="flex h-11 w-full items-center gap-2 rounded-control border border-line bg-surface px-3 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand lg:max-w-sm">
            <Search aria-hidden className="size-4 shrink-0 text-muted" />
            <span className="sr-only">Search tickets</span>
            <input type="search" inputMode="numeric" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ticket number or order number" autoComplete="off" className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted/70" />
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
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <TextField
            label="From"
            type="date"
            value={dates.from}
            max={dates.to || undefined}
            onChange={(e) => {
              setRange("custom");
              setDates({ ...dates, from: e.target.value });
              setPage(1);
            }}
          />
          <TextField
            label="To"
            type="date"
            value={dates.to}
            min={dates.from || undefined}
            error={dateProblem}
            onChange={(e) => {
              setRange("custom");
              setDates({ ...dates, to: e.target.value });
              setPage(1);
            }}
          />
          <SelectField
            label="Status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as typeof status);
              setPage(1);
            }}
          >
            <option value="all">Completed and cancelled</option>
            <option value="completed">Completed</option>
            <option value="cancelled">With a cancellation</option>
          </SelectField>
          <SelectField
            label="Station"
            value={stationId}
            onChange={(e) => {
              setStationId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All stations</option>
            {stations.map((station) => (
              <option key={station.id} value={station.id}>
                {station.name}
              </option>
            ))}
          </SelectField>
        </div>
      </div>

      {failed ? (
        <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">The tickets could not be loaded. Please try again.</p>
        </div>
      ) : !result ? (
        <Spinner label="Loading" />
      ) : rows.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <p className="font-medium text-ink">{filtered ? "No tickets found" : `No finished tickets at ${outletName} today`}</p>
          <p className="mt-1 text-sm text-muted">{filtered ? "Try another period, or change a filter." : "A ticket appears here once it is ready, served or cancelled."}</p>
        </div>
      ) : (
        <>
          <ul aria-label="Kitchen tickets" className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {rows.map((row) => {
              const cancelled = row.items.filter((item) => item.cancelledQuantity > 0);
              return (
                <li key={row.id}>
                  <button type="button" onClick={() => setOpen(row)} className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-canvas/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand">
                    <span className="min-w-0">
                      <span className="block font-medium text-brand-strong">
                        KOT #{row.number} · {ticketPlace(row)}
                      </span>
                      <span className="block truncate text-sm text-ink">{row.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</span>
                      <span className="block text-xs text-muted">
                        {whenText(row.createdAt)} · Order #{row.order.number} · {CHANNEL_LABELS[row.order.orderType]}
                        {row.ready ? ` · ready in ${duration(Math.round(ticketSeconds(row, 0)))}` : ""}
                      </span>
                      {cancelled.length > 0 && <span className="block text-xs font-medium text-danger">Cancelled: {cancelled.map((item) => `${item.cancelledQuantity} × ${item.name}${item.cancelReason ? ` (${item.cancelReason})` : ""}`).join(", ")}</span>}
                    </span>
                    <Badge tone={KOT_STATUS_TONES[row.status]}>{KOT_STATUS_LABELS[row.status]}</Badge>
                  </button>
                </li>
              );
            })}
          </ul>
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
      {open && <TicketDetail ticket={open} outletName={outletName} onClose={() => setOpen(undefined)} />}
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
        <PageHeader title="Kitchen history" description={outlet ? `Tickets ${outlet.name} has finished with. Nothing here can be changed or deleted.` : "Tickets the kitchen has finished with."} />
      </div>
      <KitchenTabs current="history" />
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

export function KitchenHistoryPage() {
  return (
    <RequirePermission permission="kitchen.use">
      <ForOutlet />
    </RequirePermission>
  );
}
