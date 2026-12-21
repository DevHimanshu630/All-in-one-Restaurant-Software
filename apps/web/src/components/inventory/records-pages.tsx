"use client";

import { Download, Printer } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { can } from "@/lib/auth";
import { istDate } from "@/lib/bills";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { baseText, type Batch, BIG_UNIT, dateText, daysText, download, enteredText, getAlerts, getItem, getMovementReport, getStockSummary, getValuation, getVarianceReport, getWastageReport, type Item, listBatches, listCategories, listMovements, MOVEMENT_LABELS, type MovementType, plainNumber, rupeesCell, toCsv, writeOffBatch } from "@/lib/inventory";
import { formatInr } from "@/lib/money";
import { updateOutletSettings } from "@/lib/outlet-settings";
import { Empty, InventoryPage, ItemPicker, lastDays, Loaded, Notice, Pager, Panel, type Period, PeriodFilter, periodProblem, Quantity, Table, td, tdRight, th, thRight, useLoad } from "./shared";
import { CategoryOptions } from "./stock-page";

type Cell = string | number | null | undefined;

/** Export and print buttons of a report. Printing is also how it is saved as a PDF. */
function ReportActions({ name, rows }: { name: string; rows: () => Cell[][] }) {
  return (
    <div className="flex gap-2 print:hidden">
      <Button variant="secondary" onClick={() => download(`${name}.csv`, toCsv(rows()))}>
        <Download aria-hidden className="size-4" />
        CSV
      </Button>
      <Button variant="secondary" onClick={() => window.print()}>
        <Printer aria-hidden className="size-4" />
        Print or save as PDF
      </Button>
    </div>
  );
}

const signed = (value: number, unit: Parameters<typeof baseText>[1]) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${baseText(Math.abs(value), unit)}`;

// --- Expiry ----------------------------------------------------------------------

function WarningDays({ outletId, days, onSaved }: { outletId: string; days: number; onSaved: () => void }) {
  const [text, setText] = useState(String(days));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const value = Number(text);
    if (!/^\d{1,2}$/.test(text.trim()) || value < 1 || value > 90) return setError("Enter 1 to 90 days.");
    setBusy(true);
    setError(undefined);
    try {
      await updateOutletSettings(outletId, { expiryWarningDays: value });
      onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Not saved. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      noValidate
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <TextField label="Warn this many days before expiry" inputMode="numeric" value={text} onChange={(event) => setText(event.target.value)} error={error} className="w-64" />
      <Button type="submit" variant="secondary" size="lg" loading={busy} disabled={text.trim() === String(days)} className={error ? "mb-[26px]" : undefined}>
        Save
      </Button>
    </form>
  );
}

function Expiry({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const [state, setState] = useState<"expired" | "expiring" | "all">("expired");
  const [writing, setWriting] = useState<Batch>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const sees = can(session, "inventory.view");
  const alerts = useLoad(`alerts:${outletId}`, (signal) => (sees ? getAlerts(outletId, signal) : Promise.resolve(undefined)));
  const batches = useLoad(`batches:${outletId}:${state}`, (signal) => listBatches(outletId, { state }, signal));
  const days = alerts.data?.warningDays ?? 7;
  const tabs = [
    { key: "expired" as const, label: "Expired", count: alerts.data?.expired },
    { key: "expiring" as const, label: "Expiring soon", count: alerts.data?.expiringSoon },
    { key: "all" as const, label: "All batches", count: undefined },
  ];

  const writeOff = async () => {
    if (!writing) return;
    setBusy(true);
    setError(undefined);
    try {
      const entry = await writeOffBatch(writing.id);
      setWriting(undefined);
      setNotice(`Batch ${writing.batchNumber} of ${writing.itemName} written off as wastage ${entry.number}.`);
      batches.reload();
      alerts.reload();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "This could not be done. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      <Panel className="mb-4 flex flex-col gap-4 p-4 lg:flex-row lg:items-end lg:justify-between">
        <div role="group" aria-label="Which batches" className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <button key={tab.key} type="button" aria-pressed={state === tab.key} onClick={() => setState(tab.key)} className={cn("flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", state === tab.key ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}>
              {tab.label}
              {tab.count !== undefined && tab.count > 0 && <span className={cn("rounded-full px-1.5 text-xs tabular-nums", tab.key === "expired" ? "bg-danger text-white" : "bg-warning text-white")}>{tab.count}</span>}
            </button>
          ))}
        </div>
        {can(session, "restaurant.manage") && alerts.data && <WarningDays key={days} outletId={outletId} days={days} onSaved={() => (alerts.reload(), batches.reload())} />}
      </Panel>
      <Loaded state={batches} what="The batches">
        {(rows) =>
          rows.length === 0 ? (
            <Empty
              title={state === "expired" ? "Nothing has expired" : state === "expiring" ? `Nothing expires in the next ${days} days` : `No batches in stock at ${outletName}`}
              text={state === "all" ? "Batches appear here for items with batch or expiry tracking switched on, once you receive stock of them." : "Only items with expiry tracking switched on are checked."}
            />
          ) : (
            <Table
              label="Batches"
              head={
                <>
                  <th scope="col" className={th}>
                    Item
                  </th>
                  <th scope="col" className={th}>
                    Batch
                  </th>
                  <th scope="col" className={thRight}>
                    In stock
                  </th>
                  <th scope="col" className={th}>
                    Expiry
                  </th>
                  <th scope="col" className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </>
              }
            >
              {rows.map((row) => (
                <tr key={row.id} className={row.state === "expired" ? "bg-danger-soft/40" : row.state === "expiring" ? "bg-warning-soft/40" : undefined}>
                  <td className={cn(td, "font-medium text-ink")}>{row.itemName}</td>
                  <td className={td}>
                    <span className="block text-ink">{row.batchNumber}</span>
                    <span className="block text-xs text-muted">Received {dateText(row.receivedOn)}</span>
                  </td>
                  <td className={tdRight}>
                    <Quantity value={row.quantity} unit={row.baseUnit} className="text-ink" />
                    {row.valuePaise !== null && <span className="block text-xs text-muted">{formatInr(row.valuePaise)}</span>}
                  </td>
                  <td className={td}>
                    {row.expiryOn && row.daysLeft !== null ? (
                      <>
                        <span className="block text-ink">{dateText(row.expiryOn)}</span>
                        <span className="mt-0.5 block">
                          <Badge tone={row.state === "expired" ? "danger" : row.state === "expiring" ? "warning" : "neutral"}>{row.daysLeft < 0 ? `Expired ${daysText(row.daysLeft)}` : `Expires ${daysText(row.daysLeft)}`}</Badge>
                        </span>
                      </>
                    ) : (
                      <span className="text-muted">No expiry date</span>
                    )}
                  </td>
                  <td className={tdRight}>
                    {row.state === "expired" && can(session, "inventory.wastage") && (
                      <Button variant="secondary" size="sm" onClick={() => setWriting(row)}>
                        Write off
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          )
        }
      </Loaded>
      {writing && (
        <Dialog
          open
          onClose={() => {
            setWriting(undefined);
            setError(undefined);
          }}
          title={`Write off batch ${writing.batchNumber}?`}
          description={`${baseText(writing.quantity, writing.baseUnit)} of ${writing.itemName} expired on ${writing.expiryOn ? dateText(writing.expiryOn) : ""}. All of it is taken out of the stock and recorded as wastage with the reason "Expired".`}
          footer={
            <>
              <Button variant="secondary" size="lg" onClick={() => setWriting(undefined)}>
                Not now
              </Button>
              <Button size="lg" loading={busy} onClick={() => void writeOff()}>
                Write it off
              </Button>
            </>
          }
        >
          {error ? <FormAlert message={error} /> : undefined}
        </Dialog>
      )}
    </>
  );
}

export function ExpiryPage() {
  return (
    <InventoryPage tab="expiry" title="Expiry" description="Batches that have expired or will soon, so they are used in time or written off.">
      {(outlet) => <Expiry outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}

// --- Movements -------------------------------------------------------------------

const MOVEMENT_TYPES = Object.keys(MOVEMENT_LABELS) as MovementType[];

function Movements({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const costs = can(session, "inventory.costs");
  // A link from the stock screen opens the history of one item.
  const [wanted] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("itemId")));
  const [item, setItem] = useState<Item>();
  const [type, setType] = useState("");
  const [period, setPeriod] = useState<Period>({ from: "", to: "" });
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  // Until the person picks or clears an item, the one in the link applies.
  const [touched, setTouched] = useState(false);
  const activeItemId = touched ? item?.id : (item?.id ?? wanted ?? undefined);

  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    getItem(wanted, controller.signal)
      .then(setItem)
      .catch(() => undefined);
    return () => controller.abort();
  }, [wanted]);

  const bad = periodProblem(period);
  const filters = { itemId: activeItemId, type: type || undefined, from: bad ? undefined : period.from || undefined, to: bad ? undefined : period.to || undefined };
  const movements = useLoad(`movements:${outletId}:${JSON.stringify(filters)}:${page}`, (signal) => listMovements(outletId, { ...filters, page, pageSize: 30 }, signal));
  const filtered = Boolean(activeItemId || type || period.from || period.to);

  const exportAll = async () => {
    setExporting(true);
    try {
      const rows: Cell[][] = [["Date and time", "Item", "Type", "Quantity", "Unit", "Stock after", "Document", "Batch", "Reason", "Note", "By", ...(costs ? ["Value (INR)"] : [])]];
      // Up to 2,000 movements: enough for a month at a busy outlet.
      for (let at = 1; at <= 20; at++) {
        const result = await listMovements(outletId, { ...filters, page: at, pageSize: 100 });
        for (const row of result.data) rows.push([whenText(row.at), row.itemName, `${MOVEMENT_LABELS[row.type]}${row.reversal ? " (reversal)" : ""}`, row.quantity, row.baseUnit, row.balanceAfter, row.sourceRef, row.batchNumber, row.reason, row.note, row.by, ...(costs ? [rupeesCell(row.valuePaise)] : [])]);
        if (at >= result.meta.totalPages) break;
      }
      download(`stock-movements-${istDate()}.csv`, toCsv(rows));
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <Panel className="mb-4 space-y-3 p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_14rem] md:items-end">
          <ItemPicker
            label="Item"
            value={item}
            onPick={(picked) => {
              setItem(picked);
              setTouched(true);
              setPage(1);
            }}
          />
          <SelectField
            label="Type"
            value={type}
            onChange={(event) => {
              setType(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Every type</option>
            {MOVEMENT_TYPES.map((value) => (
              <option key={value} value={value}>
                {MOVEMENT_LABELS[value]}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <PeriodFilter
            value={period}
            onChange={(next) => {
              setPeriod(next);
              setPage(1);
            }}
          />
          <Button variant="secondary" loading={exporting} disabled={!movements.data?.data.length} onClick={() => void exportAll()}>
            <Download aria-hidden className="size-4" />
            CSV
          </Button>
        </div>
      </Panel>
      <Loaded state={movements} what="The movements">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty title={filtered ? "No movements found" : `No stock has moved at ${outletName} yet`} text={filtered ? "Try another period, or change a filter." : "Every change of stock is listed here: purchases, wastage, counts, transfers and corrections."} />
          ) : (
            <>
              <p className="mb-3 text-sm text-muted">Newest first. A movement is never changed or deleted; a mistake is corrected by a new movement.</p>
              <Table
                label="Stock movements"
                head={
                  <>
                    <th scope="col" className={th}>
                      When
                    </th>
                    <th scope="col" className={th}>
                      Item
                    </th>
                    <th scope="col" className={th}>
                      What
                    </th>
                    <th scope="col" className={thRight}>
                      Quantity
                    </th>
                    <th scope="col" className={thRight}>
                      Stock after
                    </th>
                    {costs && (
                      <th scope="col" className={thRight}>
                        Value
                      </th>
                    )}
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className={cn(td, "whitespace-nowrap text-xs text-muted")}>
                      {whenText(row.at)}
                      <span className="block">{row.by ?? "The software"}</span>
                    </td>
                    <td className={cn(td, "font-medium text-ink")}>
                      {row.itemName}
                      {row.batchNumber && <span className="block text-xs font-normal text-muted">Batch {row.batchNumber}</span>}
                    </td>
                    <td className={td}>
                      <span className="flex flex-wrap items-center gap-1.5 text-ink">
                        {row.sourceRef ?? MOVEMENT_LABELS[row.type]}
                        {row.reversal && <Badge tone="danger">Reversal</Badge>}
                      </span>
                      <span className="block max-w-xs text-xs text-muted">
                        {row.sourceRef && !row.sourceRef.startsWith(MOVEMENT_LABELS[row.type].split(" ")[0]) ? `${MOVEMENT_LABELS[row.type]} · ` : ""}
                        {[row.reason, row.note].filter(Boolean).join(" · ")}
                      </span>
                    </td>
                    <td className={cn(tdRight, "font-medium", row.quantity > 0 ? "text-success" : "text-danger")}>
                      {signed(row.quantity, row.baseUnit)}
                      {row.enteredUnit && row.enteredUnit !== row.baseUnit && row.enteredQuantity !== null && <span className="block text-xs font-normal text-muted">{enteredText(Math.abs(row.enteredQuantity), row.enteredUnit)}</span>}
                    </td>
                    <td className={cn(tdRight, "text-ink")}>{baseText(row.balanceAfter, row.baseUnit)}</td>
                    {costs && <td className={tdRight}>{row.valuePaise === null ? "—" : formatInr(row.valuePaise)}</td>}
                  </tr>
                ))}
              </Table>
              <Pager meta={meta} shown={rows.length} onPage={setPage} />
            </>
          )
        }
      </Loaded>
    </>
  );
}

export function MovementsPage() {
  return (
    <InventoryPage tab="movements" title="Stock movements" description={(outlet) => (outlet ? `Every change of stock at ${outlet.name}, and why it happened.` : "Every change of stock, and why it happened.")}>
      {(outlet) => <Movements outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}

// --- Shared filters of valuation and reports -----------------------------------

function ScopeField({ outletName, value, onChange }: { outletName: string; value: "one" | "all"; onChange: (value: "one" | "all") => void }) {
  const { session } = useSession();
  if (session.outlets.length < 2) return null;
  return (
    <SelectField label="Outlets" value={value} onChange={(event) => onChange(event.target.value as "one" | "all")}>
      <option value="one">{outletName}</option>
      <option value="all">All my outlets together</option>
    </SelectField>
  );
}

function PrintHeading({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div className="mb-3 hidden print:block">
      <p className="text-lg font-semibold">{title}</p>
      {lines.map((line) => (
        <p key={line} className="text-sm">
          {line}
        </p>
      ))}
    </div>
  );
}

// --- Valuation -------------------------------------------------------------------

function ValuationView({ outletId, outletName }: { outletId: string; outletName: string }) {
  const [scope, setScope] = useState<"one" | "all">("one");
  const [date, setDate] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const categories = useLoad("categories", listCategories);
  const valuation = useLoad(`valuation:${outletId}:${scope}:${date}:${categoryId}`, (signal) => getValuation({ outletId: scope === "one" ? outletId : undefined, date: date || undefined, categoryId: categoryId || undefined }, signal));
  const many = scope === "all";
  const when = date ? `at the end of ${dateText(date)}` : "now";

  return (
    <>
      <Panel className="mb-4 grid grid-cols-1 gap-3 p-4 print:hidden sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
        <ScopeField outletName={outletName} value={scope} onChange={setScope} />
        <TextField label="As of (empty for now)" type="date" value={date} max={istDate()} onChange={(event) => setDate(event.target.value)} />
        <SelectField label="Category" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
          <option value="">All categories</option>
          <CategoryOptions categories={categories.data ?? []} />
        </SelectField>
      </Panel>
      <PrintHeading title="Stock valuation" lines={[many ? "All outlets" : outletName, `Value ${when}, at weighted average cost, without GST`]} />
      <Loaded state={valuation} what="The valuation">
        {(data) =>
          data.rows.length === 0 ? (
            <Empty title={date ? `No stock was held on ${dateText(date)}` : "No stock to value"} text="The value comes from the cost of your opening stock and purchases." />
          ) : (
            <>
              <div className="mb-4 grid grid-cols-1 gap-3 lg:grid-cols-[18rem_minmax(0,1fr)]">
                <Panel className="p-4">
                  <p className="text-sm text-muted">Stock value {when}</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{formatInr(data.totalPaise)}</p>
                  <p className="mt-1 text-xs text-muted">Weighted average cost, without GST. {plainNumber(data.rows.length)} lines.</p>
                </Panel>
                <Panel className="p-4">
                  <p className="mb-2 text-sm font-medium text-ink">{many ? "By outlet and category" : "By category"}</p>
                  <ul className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                    {(many ? data.outlets.map((outlet) => ({ key: outlet.outletId, name: outlet.name, valuePaise: outlet.valuePaise, strong: true })) : []).concat(data.categories.map((category) => ({ key: category.categoryId, name: category.name, valuePaise: category.valuePaise, strong: false }))).map((entry) => (
                      <li key={entry.key} className="flex justify-between gap-3">
                        <span className={cn("truncate", entry.strong ? "font-medium text-ink" : "text-muted")}>{entry.name}</span>
                        <span className="shrink-0 tabular-nums text-ink">{formatInr(entry.valuePaise)}</span>
                      </li>
                    ))}
                  </ul>
                </Panel>
              </div>
              <div className="mb-3 flex justify-end">
                <ReportActions name={`stock-valuation-${date || istDate()}`} rows={() => [[...(many ? ["Outlet"] : []), "Item", "Code", "Category", "Quantity", "Unit", "Cost per kg, l or pc (INR)", "Value (INR)"], ...data.rows.map((row) => [...(many ? [row.outletName] : []), row.name, row.code, row.categoryName, row.quantity, row.baseUnit, rupeesCell(Math.round(row.unitCostPaise)), rupeesCell(row.valuePaise)]), [...(many ? [""] : []), "Total", "", "", "", "", "", rupeesCell(data.totalPaise)]]} />
              </div>
              <Table
                label="Stock valuation"
                head={
                  <>
                    <th scope="col" className={th}>
                      Item
                    </th>
                    {many && (
                      <th scope="col" className={th}>
                        Outlet
                      </th>
                    )}
                    <th scope="col" className={thRight}>
                      Quantity
                    </th>
                    <th scope="col" className={thRight}>
                      Cost
                    </th>
                    <th scope="col" className={thRight}>
                      Value
                    </th>
                  </>
                }
                foot={
                  <tr>
                    <td className={td} colSpan={many ? 4 : 3}>
                      Total
                    </td>
                    <td className={tdRight}>{formatInr(data.totalPaise)}</td>
                  </tr>
                }
              >
                {data.rows.map((row) => (
                  <tr key={`${row.outletId}:${row.itemId}`}>
                    <td className={td}>
                      <span className="block font-medium text-ink">{row.name}</span>
                      <span className="block text-xs text-muted">
                        {row.code} · {row.categoryName}
                      </span>
                    </td>
                    {many && <td className={cn(td, "text-ink")}>{row.outletName}</td>}
                    <td className={tdRight}>
                      <Quantity value={row.quantity} unit={row.baseUnit} className="text-ink" />
                    </td>
                    <td className={tdRight}>
                      {formatInr(Math.round(row.unitCostPaise))}
                      <span className="block text-xs text-muted">per {BIG_UNIT[row.baseUnit].label}</span>
                    </td>
                    <td className={cn(tdRight, "font-medium text-ink")}>{formatInr(row.valuePaise)}</td>
                  </tr>
                ))}
              </Table>
            </>
          )
        }
      </Loaded>
    </>
  );
}

export function ValuationPage() {
  return (
    <InventoryPage tab="valuation" title="Stock valuation" description="What the stock you hold is worth.">
      {(outlet) => <ValuationView outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}

// --- Reports ---------------------------------------------------------------------

const REPORTS = [
  { key: "summary", label: "Stock summary", text: "Opening, in, out and closing for each item." },
  { key: "movements", label: "Movements by type", text: "How much moved by purchase, wastage, transfer and so on." },
  { key: "wastage", label: "Wastage by reason", text: "What was thrown away and why." },
  { key: "variance", label: "Count differences", text: "What approved stock counts found." },
  { key: "low", label: "Low stock", text: "Items at or below their minimum right now." },
  { key: "expiry", label: "Expiry", text: "Batches with an expiry date, soonest first." },
] as const;
type ReportKey = (typeof REPORTS)[number]["key"];

function Money({ paise }: { paise: number | null }) {
  return <>{paise === null ? "—" : formatInr(paise)}</>;
}

function ReportFrame({ actions, children }: { actions: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="mb-3 flex justify-end">{actions}</div>
      {children}
    </>
  );
}

function Reports({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const costs = can(session, "inventory.costs");
  const [report, setReport] = useState<ReportKey>("summary");
  const [scope, setScope] = useState<"one" | "all">("one");
  const [period, setPeriod] = useState<Period>(() => lastDays(7));
  const [categoryId, setCategoryId] = useState("");
  const [item, setItem] = useState<Item>();
  const categories = useLoad("categories", listCategories);
  const dated = report !== "low" && report !== "expiry";
  const bad = periodProblem(period) ?? (dated && (!period.from || !period.to) ? "Choose both dates." : undefined);
  const query = { outletId: scope === "one" ? outletId : undefined, from: period.from, to: period.to, categoryId: categoryId || undefined, itemId: item?.id };
  const key = `${report}:${outletId}:${dated ? JSON.stringify(query) : ""}`;
  const where = scope === "all" && dated ? "All outlets" : outletName;
  const span = dated ? `${dateText(period.from || istDate())} to ${dateText(period.to || istDate())}` : `As of ${dateText(istDate())}`;
  const current = REPORTS.find((entry) => entry.key === report);
  const file = `${report}-report-${dated ? `${period.from}-to-${period.to}` : istDate()}`;

  return (
    <>
      <div role="group" aria-label="Report" className="mb-4 flex gap-2 overflow-x-auto pb-1 print:hidden">
        {REPORTS.map((entry) => (
          <button key={entry.key} type="button" aria-pressed={report === entry.key} onClick={() => setReport(entry.key)} className={cn("h-10 shrink-0 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", report === entry.key ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}>
            {entry.label}
          </button>
        ))}
      </div>
      {dated && (
        <Panel className="mb-4 space-y-3 p-4 print:hidden">
          <PeriodFilter value={period} onChange={setPeriod} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:items-end">
            <ScopeField outletName={outletName} value={scope} onChange={setScope} />
            <SelectField label="Category" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
              <option value="">All categories</option>
              <CategoryOptions categories={categories.data ?? []} />
            </SelectField>
            <ItemPicker label="Item" value={item} onPick={setItem} />
          </div>
        </Panel>
      )}
      <p className="mb-3 text-sm text-muted print:hidden">{current?.text}</p>
      <PrintHeading title={current?.label ?? ""} lines={[where, span]} />
      {bad && dated ? (
        <Empty title="Choose a period" text={bad} />
      ) : report === "summary" ? (
        <SummaryReport loadKey={key} query={query} file={file} costs={costs} />
      ) : report === "movements" ? (
        <MovementsReport loadKey={key} query={query} file={file} costs={costs} />
      ) : report === "wastage" ? (
        <WastageReportView loadKey={key} query={query} file={file} costs={costs} />
      ) : report === "variance" ? (
        <VarianceReportView loadKey={key} query={query} file={file} costs={costs} many={scope === "all"} />
      ) : report === "low" ? (
        <LowStockReport outletId={outletId} file={file} />
      ) : (
        <ExpiryReport outletId={outletId} file={file} />
      )}
    </>
  );
}

type ReportProps = { loadKey: string; query: Record<string, string | undefined>; file: string; costs: boolean };

function SummaryReport({ loadKey, query, file, costs }: ReportProps) {
  const state = useLoad(loadKey, (signal) => getStockSummary(query, signal));
  return (
    <Loaded state={state} what="The report">
      {(data) =>
        data.rows.length === 0 ? (
          <Empty title="Nothing to report" text="No stock was held or moved in this period." />
        ) : (
          <ReportFrame actions={<ReportActions name={file} rows={() => [["Item", "Code", "Category", "Unit", "Opening", "In", "Out", "Closing", ...(costs ? ["Closing value (INR)"] : [])], ...data.rows.map((row) => [row.name, row.code, row.categoryName, row.baseUnit, row.opening, row.inward, row.outward, row.closing, ...(costs ? [rupeesCell(row.closingValuePaise)] : [])]), ...(costs ? [["Total", "", "", "", "", "", "", "", rupeesCell(data.closingValuePaise)]] : [])]} />}>
            <Table
              label="Stock summary"
              head={
                <>
                  <th scope="col" className={th}>
                    Item
                  </th>
                  <th scope="col" className={thRight}>
                    Opening
                  </th>
                  <th scope="col" className={thRight}>
                    In
                  </th>
                  <th scope="col" className={thRight}>
                    Out
                  </th>
                  <th scope="col" className={thRight}>
                    Closing
                  </th>
                  {costs && (
                    <th scope="col" className={thRight}>
                      Closing value
                    </th>
                  )}
                </>
              }
              foot={
                costs ? (
                  <tr>
                    <td className={td} colSpan={5}>
                      Total
                    </td>
                    <td className={tdRight}>
                      <Money paise={data.closingValuePaise} />
                    </td>
                  </tr>
                ) : undefined
              }
            >
              {data.rows.map((row) => (
                <tr key={row.itemId}>
                  <td className={td}>
                    <span className="block font-medium text-ink">{row.name}</span>
                    <span className="block text-xs text-muted">
                      {row.code} · {row.categoryName}
                    </span>
                  </td>
                  <td className={cn(tdRight, "text-ink")}>{baseText(row.opening, row.baseUnit)}</td>
                  <td className={cn(tdRight, row.inward > 0 ? "text-success" : "text-muted")}>{row.inward > 0 ? `+${baseText(row.inward, row.baseUnit)}` : "—"}</td>
                  <td className={cn(tdRight, row.outward > 0 ? "text-danger" : "text-muted")}>{row.outward > 0 ? `−${baseText(row.outward, row.baseUnit)}` : "—"}</td>
                  <td className={cn(tdRight, "font-medium text-ink")}>{baseText(row.closing, row.baseUnit)}</td>
                  {costs && (
                    <td className={tdRight}>
                      <Money paise={row.closingValuePaise} />
                    </td>
                  )}
                </tr>
              ))}
            </Table>
          </ReportFrame>
        )
      }
    </Loaded>
  );
}

function MovementsReport({ loadKey, query, file, costs }: ReportProps) {
  const state = useLoad(loadKey, (signal) => getMovementReport(query, signal));
  return (
    <Loaded state={state} what="The report">
      {(data) =>
        data.rows.length === 0 ? (
          <Empty title="Nothing to report" text="No stock moved in this period." />
        ) : (
          <ReportFrame actions={<ReportActions name={file} rows={() => [["Type", "Item", "Code", "Unit", "Quantity", "Movements", ...(costs ? ["Value (INR)"] : [])], ...data.rows.map((row) => [MOVEMENT_LABELS[row.type], row.name, row.code, row.baseUnit, row.quantity, row.movements, ...(costs ? [rupeesCell(row.valuePaise)] : [])])]} />}>
            <div className="space-y-4">
              {data.types.map((type) => (
                <Table
                  key={type.type}
                  label={MOVEMENT_LABELS[type.type]}
                  head={
                    <>
                      <th scope="col" className={th}>
                        {MOVEMENT_LABELS[type.type]}
                      </th>
                      <th scope="col" className={thRight}>
                        Quantity
                      </th>
                      <th scope="col" className={thRight}>
                        Movements
                      </th>
                      {costs && (
                        <th scope="col" className={thRight}>
                          Value
                        </th>
                      )}
                    </>
                  }
                  foot={
                    <tr>
                      <td className={td} colSpan={2}>
                        {type.items} item{type.items === 1 ? "" : "s"}
                      </td>
                      <td className={tdRight}>{type.movements}</td>
                      {costs && (
                        <td className={tdRight}>
                          <Money paise={type.valuePaise} />
                        </td>
                      )}
                    </tr>
                  }
                >
                  {data.rows
                    .filter((row) => row.type === type.type)
                    .map((row) => (
                      <tr key={row.itemId}>
                        <td className={td}>
                          <span className="block font-medium text-ink">{row.name}</span>
                          <span className="block text-xs text-muted">{row.code}</span>
                        </td>
                        <td className={cn(tdRight, "font-medium", row.quantity > 0 ? "text-success" : row.quantity < 0 ? "text-danger" : "text-muted")}>{signed(row.quantity, row.baseUnit)}</td>
                        <td className={tdRight}>{row.movements}</td>
                        {costs && (
                          <td className={tdRight}>
                            <Money paise={row.valuePaise} />
                          </td>
                        )}
                      </tr>
                    ))}
                </Table>
              ))}
            </div>
          </ReportFrame>
        )
      }
    </Loaded>
  );
}

function WastageReportView({ loadKey, query, file, costs }: ReportProps) {
  const state = useLoad(loadKey, (signal) => getWastageReport(query, signal));
  return (
    <Loaded state={state} what="The report">
      {(data) =>
        data.rows.length === 0 ? (
          <Empty title="No wastage in this period" text="Entries that were taken back are not counted." />
        ) : (
          <ReportFrame actions={<ReportActions name={file} rows={() => [["Reason", "Item", "Code", "Unit", "Quantity", "Entries", ...(costs ? ["Cost (INR)"] : [])], ...data.rows.map((row) => [row.reason, row.name, row.code, row.baseUnit, row.quantity, row.entries, ...(costs ? [rupeesCell(row.valuePaise)] : [])]), ...(costs ? [["Total", "", "", "", "", "", rupeesCell(data.totalPaise)]] : [])]} />}>
            <ul aria-label="By reason" className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              {data.reasons.map((reason) => (
                <li key={reason.reason} className="rounded-card border border-line bg-surface p-3">
                  <p className="truncate text-sm text-muted">{reason.reason}</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{reason.valuePaise === null ? `${reason.entries} entr${reason.entries === 1 ? "y" : "ies"}` : formatInr(reason.valuePaise)}</p>
                  {reason.valuePaise !== null && (
                    <p className="text-xs text-muted">
                      {reason.entries} entr{reason.entries === 1 ? "y" : "ies"}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <Table
              label="Wastage"
              head={
                <>
                  <th scope="col" className={th}>
                    Item
                  </th>
                  <th scope="col" className={th}>
                    Reason
                  </th>
                  <th scope="col" className={thRight}>
                    Quantity
                  </th>
                  <th scope="col" className={thRight}>
                    Entries
                  </th>
                  {costs && (
                    <th scope="col" className={thRight}>
                      Cost
                    </th>
                  )}
                </>
              }
              foot={
                costs ? (
                  <tr>
                    <td className={td} colSpan={4}>
                      Total
                    </td>
                    <td className={tdRight}>
                      <Money paise={data.totalPaise} />
                    </td>
                  </tr>
                ) : undefined
              }
            >
              {data.rows.map((row) => (
                <tr key={`${row.reason}:${row.itemId}`}>
                  <td className={td}>
                    <span className="block font-medium text-ink">{row.name}</span>
                    <span className="block text-xs text-muted">{row.code}</span>
                  </td>
                  <td className={cn(td, "text-ink")}>{row.reason}</td>
                  <td className={cn(tdRight, "text-ink")}>{baseText(row.quantity, row.baseUnit)}</td>
                  <td className={tdRight}>{row.entries}</td>
                  {costs && (
                    <td className={tdRight}>
                      <Money paise={row.valuePaise} />
                    </td>
                  )}
                </tr>
              ))}
            </Table>
          </ReportFrame>
        )
      }
    </Loaded>
  );
}

function VarianceReportView({ loadKey, query, file, costs, many }: ReportProps & { many: boolean }) {
  const state = useLoad(loadKey, (signal) => getVarianceReport(query, signal));
  return (
    <Loaded state={state} what="The report">
      {(data) =>
        data.rows.length === 0 ? (
          <Empty title="No differences in this period" text="Differences appear here when a stock count is approved." />
        ) : (
          <ReportFrame actions={<ReportActions name={file} rows={() => [["Count", "Approved", ...(many ? ["Outlet"] : []), "Item", "Code", "Unit", "System", "Counted", "Difference", ...(costs ? ["Value (INR)"] : [])], ...data.rows.map((row) => [row.countNumber, row.approvedAt ? whenText(row.approvedAt) : "", ...(many ? [row.outletName] : []), row.name, row.code, row.baseUnit, row.systemQuantity, row.countedQuantity, row.variance, ...(costs ? [rupeesCell(row.valuePaise)] : [])]), ...(costs ? [["Total", "", ...(many ? [""] : []), "", "", "", "", "", "", rupeesCell(data.totalPaise)]] : [])]} />}>
            <Table
              label="Count differences"
              head={
                <>
                  <th scope="col" className={th}>
                    Item
                  </th>
                  <th scope="col" className={th}>
                    Count
                  </th>
                  <th scope="col" className={thRight}>
                    System
                  </th>
                  <th scope="col" className={thRight}>
                    Counted
                  </th>
                  <th scope="col" className={thRight}>
                    Difference
                  </th>
                  {costs && (
                    <th scope="col" className={thRight}>
                      Value
                    </th>
                  )}
                </>
              }
              foot={
                costs ? (
                  <tr>
                    <td className={td} colSpan={5}>
                      Total difference
                    </td>
                    <td className={cn(tdRight, (data.totalPaise ?? 0) < 0 && "text-danger")}>
                      <Money paise={data.totalPaise} />
                    </td>
                  </tr>
                ) : undefined
              }
            >
              {data.rows.map((row) => (
                <tr key={`${row.countNumber}:${row.outletName}:${row.itemId}`}>
                  <td className={td}>
                    <span className="block font-medium text-ink">{row.name}</span>
                    <span className="block text-xs text-muted">{row.code}</span>
                  </td>
                  <td className={cn(td, "text-ink")}>
                    Count {row.countNumber}
                    <span className="block text-xs text-muted">
                      {row.approvedAt ? whenText(row.approvedAt) : ""}
                      {many ? ` · ${row.outletName}` : ""}
                    </span>
                  </td>
                  <td className={cn(tdRight, "text-ink")}>{baseText(row.systemQuantity, row.baseUnit)}</td>
                  <td className={cn(tdRight, "text-ink")}>{baseText(row.countedQuantity, row.baseUnit)}</td>
                  <td className={cn(tdRight, "font-medium", row.variance > 0 ? "text-success" : "text-danger")}>{signed(row.variance, row.baseUnit)}</td>
                  {costs && (
                    <td className={cn(tdRight, (row.valuePaise ?? 0) < 0 && "text-danger")}>
                      <Money paise={row.valuePaise} />
                    </td>
                  )}
                </tr>
              ))}
            </Table>
          </ReportFrame>
        )
      }
    </Loaded>
  );
}

function LowStockReport({ outletId, file }: { outletId: string; file: string }) {
  const state = useLoad(`low:${outletId}`, (signal) => getAlerts(outletId, signal));
  return (
    <Loaded state={state} what="The report">
      {(data) =>
        data.lowStock.length === 0 ? (
          <Empty title="Nothing is low on stock" text="Every item with a minimum level is above it. Items without a minimum level are never listed." />
        ) : (
          <ReportFrame actions={<ReportActions name={file} rows={() => [["Item", "Code", "Unit", "In stock", "Minimum", "Reorder quantity", "Low since"], ...data.lowStock.map((row) => [row.name, row.code, row.baseUnit, row.quantity, row.minLevel, row.reorderQuantity, whenText(row.since)])]} />}>
            <Table
              label="Low stock"
              head={
                <>
                  <th scope="col" className={th}>
                    Item
                  </th>
                  <th scope="col" className={thRight}>
                    In stock
                  </th>
                  <th scope="col" className={thRight}>
                    Minimum
                  </th>
                  <th scope="col" className={thRight}>
                    Reorder
                  </th>
                  <th scope="col" className={th}>
                    Low since
                  </th>
                </>
              }
            >
              {data.lowStock.map((row) => (
                <tr key={row.itemId}>
                  <td className={td}>
                    <span className="block font-medium text-ink">{row.name}</span>
                    <span className="block text-xs text-muted">{row.code}</span>
                  </td>
                  <td className={cn(tdRight, "font-medium text-danger")}>{baseText(row.quantity, row.baseUnit)}</td>
                  <td className={cn(tdRight, "text-ink")}>{baseText(row.minLevel, row.baseUnit)}</td>
                  <td className={cn(tdRight, "text-ink")}>{row.reorderQuantity === null ? "—" : baseText(row.reorderQuantity, row.baseUnit)}</td>
                  <td className={cn(td, "whitespace-nowrap text-xs text-muted")}>{whenText(row.since)}</td>
                </tr>
              ))}
            </Table>
          </ReportFrame>
        )
      }
    </Loaded>
  );
}

function ExpiryReport({ outletId, file }: { outletId: string; file: string }) {
  const state = useLoad(`expiry-report:${outletId}`, (signal) => listBatches(outletId, { state: "all" }, signal));
  return (
    <Loaded state={state} what="The report">
      {(all) => {
        const rows = all.filter((batch) => batch.expiryOn !== null);
        return rows.length === 0 ? (
          <Empty title="No batches with an expiry date" text="Only items with expiry tracking switched on appear here." />
        ) : (
          <ReportFrame actions={<ReportActions name={file} rows={() => [["Item", "Batch", "Unit", "In stock", "Expiry date", "Days left", "Status"], ...rows.map((row) => [row.itemName, row.batchNumber, row.baseUnit, row.quantity, row.expiryOn, row.daysLeft, row.state === "expired" ? "Expired" : row.state === "expiring" ? "Expiring soon" : "Fine"])]} />}>
            <Table
              label="Expiry"
              head={
                <>
                  <th scope="col" className={th}>
                    Item
                  </th>
                  <th scope="col" className={th}>
                    Batch
                  </th>
                  <th scope="col" className={thRight}>
                    In stock
                  </th>
                  <th scope="col" className={th}>
                    Expiry
                  </th>
                </>
              }
            >
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className={cn(td, "font-medium text-ink")}>{row.itemName}</td>
                  <td className={cn(td, "text-ink")}>{row.batchNumber}</td>
                  <td className={cn(tdRight, "text-ink")}>{baseText(row.quantity, row.baseUnit)}</td>
                  <td className={td}>
                    <span className="text-ink">{row.expiryOn ? dateText(row.expiryOn) : ""}</span>{" "}
                    <Badge tone={row.state === "expired" ? "danger" : row.state === "expiring" ? "warning" : "neutral"}>{row.daysLeft !== null ? (row.daysLeft < 0 ? `Expired ${daysText(row.daysLeft)}` : daysText(row.daysLeft)) : ""}</Badge>
                  </td>
                </tr>
              ))}
            </Table>
          </ReportFrame>
        );
      }}
    </Loaded>
  );
}

export function ReportsPage() {
  return (
    <InventoryPage tab="reports" title="Inventory reports" description="Stock, waste and losses for a period, ready to export.">
      {(outlet) => <Reports outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}
