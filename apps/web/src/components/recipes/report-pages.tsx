"use client";

import { Download, Printer } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Empty, lastDays, Loaded, Notice, Pager, Panel, type Period, PeriodFilter, periodProblem, Table, td, tdRight, th, thRight, useLoad } from "@/components/inventory/shared";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { can, readFormError } from "@/lib/auth";
import { istDate } from "@/lib/bills";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { baseText, download, friendlyText, listCounts, plainNumber, rupeesCell, toCsv } from "@/lib/inventory";
import { formatInr } from "@/lib/money";
import { changeText, type ConsumptionRow, costText, getConsumption, getProfitability, listCostChanges, listDeductions, percentText, type ProfitRow, retryDeductions } from "@/lib/recipes";
import { RecipesPage } from "./section";

type Cell = string | number | null | undefined;

function ReportActions({ name, rows }: { name: string; rows: () => Cell[][] }) {
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Button variant="secondary" onClick={() => download(`${name}.csv`, toCsv(rows()))}>
        <Download aria-hidden className="size-4" />
        Download CSV
      </Button>
      <Button variant="secondary" onClick={() => window.print()}>
        <Printer aria-hidden className="size-4" />
        Print
      </Button>
    </div>
  );
}

const chip = (active: boolean) => cn("h-9 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", active ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink");

function Stat({ label, value, tone }: { label: string; value: string; tone?: "danger" | "success" }) {
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className={cn("mt-1 text-xl font-semibold tabular-nums", tone === "danger" ? "text-danger" : tone === "success" ? "text-success" : "text-ink")}>{value}</p>
    </div>
  );
}

// --- Cost changes ----------------------------------------------------------------

const CAUSES = { purchase: "Price paid changed", recipe: "Recipe changed", first: "First cost" } as const;

function CostChanges({ outletId, outletName }: { outletId: string; outletName: string }) {
  const [page, setPage] = useState(1);
  const [above, setAbove] = useState(false);
  const changes = useLoad(`cost-changes:${outletId}:${above}:${page}`, (signal) => listCostChanges(outletId, { page, aboveTarget: above || undefined }, signal));
  return (
    <Loaded state={changes} what="The cost changes">
      {({ data: rows, meta, aboveTargetNow }) => (
        <>
          {aboveTargetNow > 0 && (
            <Notice tone="warning">
              {aboveTargetNow === 1 ? "1 dish costs" : `${aboveTargetNow} dishes cost`} more to make than the food cost target at {outletName}.{" "}
              <Link href="/recipes" className="font-medium text-brand-strong underline-offset-2 hover:underline">
                See the dishes
              </Link>
            </Notice>
          )}
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Show">
            <button type="button" aria-pressed={!above} onClick={() => (setAbove(false), setPage(1))} className={chip(!above)}>
              Every change
            </button>
            <button type="button" aria-pressed={above} onClick={() => (setAbove(true), setPage(1))} className={chip(above)}>
              Above target only
            </button>
          </div>
          {rows.length === 0 ? (
            <Empty title={above ? "No change took a dish above the target" : "No cost has changed yet"} text="When you record a purchase at a new price, every recipe that uses the item is costed again and the change is listed here." />
          ) : (
            <>
              <Table
                label="Cost changes"
                head={
                  <>
                    <th scope="col" className={th}>
                      Recipe
                    </th>
                    <th scope="col" className={th}>
                      Why
                    </th>
                    <th scope="col" className={thRight}>
                      Was
                    </th>
                    <th scope="col" className={thRight}>
                      Now
                    </th>
                    <th scope="col" className={thRight}>
                      Food cost
                    </th>
                  </>
                }
              >
                {rows.map((row) => {
                  const up = row.oldCostPaise !== null && row.newCostPaise !== null && row.newCostPaise > row.oldCostPaise;
                  return (
                    <tr key={row.id}>
                      <td className={td}>
                        <span className="font-medium text-ink">{row.name}</span>
                        <span className="block text-xs text-muted">{whenText(row.at)}</span>
                      </td>
                      <td className={cn(td, "text-ink")}>
                        {CAUSES[row.cause]}
                        {row.causeItemName && <span className="block text-xs text-muted">{row.causeItemName}</span>}
                      </td>
                      <td className={tdRight}>{row.oldCostPaise === null ? <span className="text-muted">—</span> : costText(row.oldCostPaise)}</td>
                      <td className={tdRight}>
                        <span className="font-medium text-ink">{row.newCostPaise === null ? "—" : costText(row.newCostPaise)}</span>
                        {row.oldCostPaise !== null && row.newCostPaise !== null && row.oldCostPaise !== row.newCostPaise && <span className={cn("block text-xs", up ? "text-danger" : "text-success")}>{changeText(row.oldCostPaise, row.newCostPaise)}</span>}
                        {!row.complete && <span className="block text-xs text-warning">An ingredient has no price</span>}
                      </td>
                      <td className={tdRight}>
                        {row.foodCostPercent === null ? (
                          <span className="text-muted">—</span>
                        ) : (
                          <span className={cn("font-medium", row.aboveTarget ? "text-danger" : "text-ink")}>
                            {percentText(row.foodCostPercent)}
                            {row.aboveTarget && <span className="block text-xs font-normal">Above target</span>}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </Table>
              <Pager meta={meta} shown={rows.length} onPage={setPage} />
            </>
          )}
        </>
      )}
    </Loaded>
  );
}

export function CostChangesPage() {
  return (
    <RecipesPage tab="costs" title="Cost changes" description="Recipes whose cost moved, and why. Costs follow what you pay without anyone doing anything.">
      {(outlet) => <CostChanges outletId={outlet.id} outletName={outlet.name} />}
    </RecipesPage>
  );
}

// --- Profit by dish --------------------------------------------------------------

type SortKey = "name" | "price" | "cost" | "profit" | "percent" | "sold" | "total";
const SORTS: Record<SortKey, (row: ProfitRow) => number | string> = {
  name: (row) => `${row.name} ${row.detail ?? ""}`.toLowerCase(),
  price: (row) => row.pricePaise,
  cost: (row) => row.costPaise ?? -1,
  profit: (row) => row.profitPaise ?? -Infinity,
  percent: (row) => row.foodCostPercent ?? -1,
  sold: (row) => row.soldQuantity,
  total: (row) => row.soldProfitPaise ?? -Infinity,
};

function Profit({ outletId, outletName }: { outletId: string; outletName: string }) {
  const [period, setPeriod] = useState<Period>(() => lastDays(30));
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: "total", down: true });
  const bad = periodProblem(period);
  const report = useLoad(`profit:${outletId}:${bad ? "" : `${period.from}:${period.to}`}`, (signal) => getProfitability(outletId, { from: period.from || undefined, to: period.to || undefined }, signal));
  const head = (key: SortKey, label: string, right = true) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.down ? "descending" : "ascending") : undefined} className={right ? thRight : th}>
      <button type="button" onClick={() => setSort((old) => ({ key, down: old.key === key ? !old.down : key !== "name" }))} className="font-medium uppercase tracking-wide hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
        {label}
        <span aria-hidden className="ml-1">
          {sort.key === key ? (sort.down ? "↓" : "↑") : ""}
        </span>
      </button>
    </th>
  );
  return (
    <>
      <Panel className="mb-4 p-4 print:hidden">
        <PeriodFilter value={period} onChange={setPeriod} />
      </Panel>
      <Loaded state={report} what="The report">
        {(data) => {
          const costed = data.rows.filter((row) => row.missing === null);
          const missing = data.rows.filter((row) => row.missing !== null);
          const value = SORTS[sort.key];
          const rows = [...costed].sort((a, b) => {
            const [x, y] = [value(a), value(b)];
            const order = typeof x === "string" || typeof y === "string" ? String(x).localeCompare(String(y)) : x - y;
            return sort.down ? -order : order;
          });
          const uncosted = costed.filter((row) => row.soldQuantity > 0 && row.soldProfitPaise === null).length;
          const csv = (): Cell[][] => [
            ["Dish", "Size", "Category", "Price before GST", "Cost per portion", "Profit per portion", "Food cost %", "Sold", "Sales before GST", "Cost of what was sold", "Gross profit"],
            ...[...rows, ...missing].map((row) => [row.name, row.detail, row.category, rupeesCell(row.pricePaise), row.costPaise === null ? (row.missing === "no_recipe" ? "No recipe" : "No price") : (row.costPaise / 100).toFixed(2), row.profitPaise === null ? "" : (row.profitPaise / 100).toFixed(2), row.foodCostPercent, row.soldQuantity, rupeesCell(row.salesPaise), row.soldProfitPaise === null ? "" : rupeesCell(row.soldCostPaise), row.soldProfitPaise === null ? "" : rupeesCell(row.soldProfitPaise)]),
          ];
          if (data.rows.length === 0) return <Empty title="The menu has no items yet" text="Add what you sell under Menu and write its recipe to see what it earns." />;
          return (
            <>
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="grid flex-1 grid-cols-2 gap-3 lg:grid-cols-4">
                  <Stat label="Sales before GST" value={formatInr(data.totals.salesPaise)} />
                  <Stat label="Cost of ingredients" value={formatInr(data.totals.costPaise)} />
                  <Stat label="Gross profit" value={formatInr(data.totals.profitPaise)} tone={data.totals.profitPaise < 0 ? "danger" : "success"} />
                  <Stat label="Food cost" value={data.totals.foodCostPercent === null ? "—" : percentText(data.totals.foodCostPercent)} tone={data.totals.foodCostPercent !== null && data.totals.foodCostPercent > data.targetPercent ? "danger" : undefined} />
                </div>
                <ReportActions name={`profit-by-dish-${istDate()}`} rows={csv} />
              </div>
              {uncosted > 0 && (
                <Notice tone="warning">
                  {uncosted === 1 ? "1 dish was" : `${uncosted} dishes were`} sold before {uncosted === 1 ? "its" : "their"} stock could be deducted, so {uncosted === 1 ? "its" : "their"} profit for the period is not known and is left out of the totals.{" "}
                  <Link href="/recipes/deductions" className="font-medium text-brand-strong underline-offset-2 hover:underline">
                    See what was not deducted
                  </Link>
                </Notice>
              )}
              {rows.length > 0 && (
                <Table
                  label="Profit by dish"
                  head={
                    <>
                      {head("name", "Dish", false)}
                      {head("price", "Price")}
                      {head("cost", "Cost")}
                      {head("profit", "Profit each")}
                      {head("percent", "Food cost")}
                      {head("sold", "Sold")}
                      {head("total", "Gross profit")}
                    </>
                  }
                >
                  {rows.map((row) => (
                    <tr key={`${row.menuItemId}:${row.variantId ?? ""}`}>
                      <td className={td}>
                        <span className="font-medium text-ink">{row.name}</span>
                        {row.detail && <span className="ml-2 text-sm text-ink">{row.detail}</span>}
                        <span className="block text-xs text-muted">{row.category}</span>
                      </td>
                      <td className={tdRight}>{formatInr(row.pricePaise)}</td>
                      <td className={tdRight}>{row.costPaise === null ? "—" : costText(row.costPaise)}</td>
                      <td className={cn(tdRight, row.profitPaise !== null && row.profitPaise < 0 && "text-danger")}>{row.profitPaise === null ? "—" : costText(row.profitPaise)}</td>
                      <td className={tdRight}>
                        {row.foodCostPercent === null ? (
                          "—"
                        ) : (
                          <span className={cn("font-medium", row.aboveTarget ? "text-danger" : "text-ink")}>
                            {percentText(row.foodCostPercent)}
                            {row.aboveTarget && <span className="block text-xs font-normal">Above target</span>}
                          </span>
                        )}
                      </td>
                      <td className={tdRight}>{plainNumber(row.soldQuantity)}</td>
                      <td className={tdRight}>
                        {row.soldQuantity === 0 ? <span className="text-muted">—</span> : row.soldProfitPaise === null ? <span className="text-warning">Not known</span> : <span className={cn("font-medium", row.soldProfitPaise < 0 ? "text-danger" : "text-ink")}>{formatInr(row.soldProfitPaise)}</span>}
                        {row.soldQuantity > 0 && <span className="block text-xs text-muted">on {formatInr(row.salesPaise)}</span>}
                      </td>
                    </tr>
                  ))}
                </Table>
              )}
              {missing.length > 0 && (
                <section aria-label="Dishes with no cost" className="mt-8">
                  <h2 className="text-base font-semibold text-ink">Dishes with no cost yet</h2>
                  <p className="mb-3 mt-1 text-sm text-muted">These are not counted as costing nothing: their profit is simply not known until the recipe is complete.</p>
                  <Table
                    label="Dishes with no cost"
                    head={
                      <>
                        <th scope="col" className={th}>
                          Dish
                        </th>
                        <th scope="col" className={th}>
                          What is missing
                        </th>
                        <th scope="col" className={thRight}>
                          Price
                        </th>
                        <th scope="col" className={thRight}>
                          Sold
                        </th>
                      </>
                    }
                  >
                    {missing.map((row) => (
                      <tr key={`${row.menuItemId}:${row.variantId ?? ""}`}>
                        <td className={td}>
                          <span className="font-medium text-ink">{row.name}</span>
                          {row.detail && <span className="ml-2 text-sm text-ink">{row.detail}</span>}
                          <span className="block text-xs text-muted">{row.category}</span>
                        </td>
                        <td className={td}>{row.missing === "no_recipe" ? <Badge tone="danger">No recipe</Badge> : <Badge tone="warning">An ingredient has no price</Badge>}</td>
                        <td className={tdRight}>{formatInr(row.pricePaise)}</td>
                        <td className={tdRight}>{plainNumber(row.soldQuantity)}</td>
                      </tr>
                    ))}
                  </Table>
                </section>
              )}
              <p className="mt-3 text-xs text-muted">
                {outletName}. Prices and sales are without GST. Profit for the period uses what the ingredients cost on the day each dish was sold; cost and profit per portion use today&rsquo;s cost. Food cost target {data.targetPercent}%.
              </p>
            </>
          );
        }}
      </Loaded>
    </>
  );
}

export function ProfitPage() {
  return (
    <RecipesPage tab="profit" wide title="Profit by dish" description="What each dish costs to make and what it earns, so you know what to promote, reprice or take off the menu.">
      {(outlet) => <Profit outletId={outlet.id} outletName={outlet.name} />}
    </RecipesPage>
  );
}

// --- Consumption -----------------------------------------------------------------

function ConsumptionReport({ outletId, fromId, toId, showCosts }: { outletId: string; fromId: string; toId: string; showCosts: boolean }) {
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const report = useLoad(`consumption:${outletId}:${fromId}:${toId}`, (signal) => getConsumption(outletId, { fromCountId: fromId, toCountId: toId }, signal));
  const quantity = (row: ConsumptionRow, value: number) => friendlyText(value, row.baseUnit);
  return (
    <Loaded state={report} what="The report">
      {(data) => {
        const rows = flaggedOnly ? data.rows.filter((row) => row.flagged) : data.rows;
        const csv = (): Cell[][] => [
          ["Item", "Category", "Unit", "Opening", "Received", "Sent to other outlets", "Closing", "Actually used", "Should have used", "Wastage recorded", "Unexplained", "Unexplained %", ...(showCosts ? ["Unexplained value"] : [])],
          ...data.rows.map((row) => [row.itemName, row.category, row.baseUnit, row.opening, row.received, row.transferredOut, row.closing, row.actual, row.theoretical, row.wastage, row.unexplained, row.unexplainedPercent, ...(showCosts ? [rupeesCell(row.unexplainedPaise)] : [])]),
        ];
        if (data.rows.length === 0) return <Empty title="No item was counted both times" text="Only items that are in both stock counts can be compared. Choose two counts that cover the same items." />;
        return (
          <>
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="grid flex-1 grid-cols-2 gap-3 lg:grid-cols-3">
                <Stat label="Items compared" value={String(data.rows.length)} />
                <Stat label={`Off by more than ${data.flagAbovePercent}%`} value={String(data.totals.flagged)} tone={data.totals.flagged > 0 ? "danger" : "success"} />
                {data.totals.unexplainedPaise !== null && <Stat label="Unexplained, at cost" value={formatInr(data.totals.unexplainedPaise)} tone={data.totals.unexplainedPaise > 0 ? "danger" : undefined} />}
              </div>
              <ReportActions name={`consumption-count-${data.from.number}-to-${data.to.number}`} rows={csv} />
            </div>
            <div className="mb-4 flex flex-wrap gap-2 print:hidden" role="group" aria-label="Show">
              <button type="button" aria-pressed={!flaggedOnly} onClick={() => setFlaggedOnly(false)} className={chip(!flaggedOnly)}>
                All items
              </button>
              <button type="button" aria-pressed={flaggedOnly} onClick={() => setFlaggedOnly(true)} className={chip(flaggedOnly)}>
                Only those that are off
              </button>
            </div>
            {rows.length === 0 ? (
              <Empty title="Nothing is off" text={`Every item is within ${data.flagAbovePercent}% of what the recipes say.`} />
            ) : (
              <Table
                label="Consumption"
                head={
                  <>
                    <th scope="col" className={th}>
                      Item
                    </th>
                    <th scope="col" className={thRight}>
                      Actually used
                    </th>
                    <th scope="col" className={thRight}>
                      Should have used
                    </th>
                    <th scope="col" className={thRight}>
                      Wastage recorded
                    </th>
                    <th scope="col" className={thRight}>
                      Unexplained
                    </th>
                    {showCosts && (
                      <th scope="col" className={thRight}>
                        Value
                      </th>
                    )}
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={row.itemId}>
                    <td className={td}>
                      <span className="font-medium text-ink">{row.itemName}</span>
                      <span className="block text-xs text-muted">
                        {quantity(row, row.opening)} at the start{row.received !== 0 ? `, ${quantity(row, row.received)} came in` : ""}
                        {row.transferredOut !== 0 ? `, ${quantity(row, row.transferredOut)} sent out` : ""}, {quantity(row, row.closing)} at the end
                      </span>
                    </td>
                    <td className={tdRight}>{quantity(row, row.actual)}</td>
                    <td className={tdRight}>{quantity(row, row.theoretical)}</td>
                    <td className={tdRight}>{row.wastage === 0 ? <span className="text-muted">—</span> : quantity(row, row.wastage)}</td>
                    <td className={tdRight}>
                      {row.unexplained === 0 ? (
                        <span className="text-muted">None</span>
                      ) : (
                        <span className={cn("font-medium", row.flagged ? "text-danger" : "text-ink")}>
                          {row.unexplained > 0 ? `${baseText(row.unexplained, row.baseUnit)} missing` : `${baseText(-row.unexplained, row.baseUnit)} extra`}
                          {row.unexplainedPercent !== null && <span className="block text-xs font-normal">{percentText(Math.abs(row.unexplainedPercent))} of what should be used</span>}
                        </span>
                      )}
                    </td>
                    {showCosts && <td className={cn(tdRight, row.flagged && "text-danger")}>{row.unexplainedPaise === null || row.unexplainedPaise === 0 ? <span className="text-muted">—</span> : formatInr(row.unexplainedPaise)}</td>}
                  </tr>
                ))}
              </Table>
            )}
            <p className="mt-3 text-xs text-muted">
              From count {data.from.number} ({whenText(data.from.at)}) to count {data.to.number} ({whenText(data.to.at)}). &ldquo;Should have used&rdquo; is what the recipes say for the dishes sold and the preparations made. &ldquo;Missing&rdquo; is stock that left with no sale and no wastage entry: over-portioning, spillage that was not recorded, or theft.
            </p>
          </>
        );
      }}
    </Loaded>
  );
}

function ConsumptionChooser({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const counts = useLoad(`consumption-counts:${outletId}`, async (signal) => {
    // The counts that can anchor a period: approved ones, newest first.
    const pages = await Promise.all([1, 2, 3].map((page) => listCounts(outletId, page, signal).catch(() => undefined)));
    return pages.flatMap((page) => page?.data ?? []).filter((count) => count.status === "approved");
  });
  const [from, setFrom] = useState<string>();
  const [to, setTo] = useState<string>();
  return (
    <Loaded state={counts} what="The stock counts">
      {(approved) => {
        if (approved.length < 2) {
          return (
            <Empty
              title="This report needs two approved stock counts"
              text={`It compares what the recipes used with what left the shelves between two counts. ${outletName} has ${approved.length === 0 ? "no approved count yet" : "one approved count so far"}: count the stock now and again at the end of the week.`}
              action={
                <Link href="/inventory/counts" className="inline-flex h-10 items-center rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong">
                  Go to stock counts
                </Link>
              }
            />
          );
        }
        const toId = to ?? approved[0].id;
        const later = approved.findIndex((count) => count.id === toId);
        const earlier = approved.slice(later + 1);
        const fromId = from && earlier.some((count) => count.id === from) ? from : earlier[0]?.id;
        const label = (count: (typeof approved)[number]) => `Count ${count.number}${count.categoryName ? ` · ${count.categoryName}` : ""} · ${count.decidedAt ? whenText(count.decidedAt) : ""}`;
        return (
          <>
            <Panel className="mb-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 print:hidden">
              <SelectField label="From the count" value={fromId ?? ""} onChange={(event) => setFrom(event.target.value)} hint={earlier.length === 0 ? "There is no earlier approved count." : undefined}>
                {earlier.map((count) => (
                  <option key={count.id} value={count.id}>
                    {label(count)}
                  </option>
                ))}
              </SelectField>
              <SelectField label="To the count" value={toId} onChange={(event) => setTo(event.target.value)}>
                {approved.slice(0, -1).map((count) => (
                  <option key={count.id} value={count.id}>
                    {label(count)}
                  </option>
                ))}
              </SelectField>
            </Panel>
            {fromId ? <ConsumptionReport outletId={outletId} fromId={fromId} toId={toId} showCosts={can(session, "inventory.costs")} /> : <Empty title="Choose a later count to end at" text="The period needs a count at its start and one at its end." />}
          </>
        );
      }}
    </Loaded>
  );
}

export function ConsumptionPage() {
  return (
    <RecipesPage tab="consumption" wide title="Consumption" description="What the kitchen should have used by the recipes, against what really left the stock.">
      {(outlet) => <ConsumptionChooser outletId={outlet.id} outletName={outlet.name} />}
    </RecipesPage>
  );
}

// --- Not deducted ----------------------------------------------------------------

function Deductions({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const manages = can(session, "recipes.manage");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone?: "success" | "warning" | "danger" }>();
  const list = useLoad(`deductions:${outletId}:${page}`, (signal) => listDeductions(outletId, { page }, signal));
  const retry = async () => {
    setBusy(true);
    try {
      const done = await retryDeductions(outletId);
      setNotice(
        done.retried === 0
          ? { text: "Nothing could be deducted yet: these dishes still have no recipe in use.", tone: "warning" }
          : { text: `${done.retried} sale${done.retried === 1 ? " is" : "s are"} being deducted now with the recipes as they are today.${done.stillWithoutRecipe > 0 ? ` ${done.stillWithoutRecipe} still ${done.stillWithoutRecipe === 1 ? "has" : "have"} no recipe.` : ""}` },
      );
      setPage(1);
      // The stock is changed a few seconds later: look again then.
      setTimeout(list.reload, 6500);
      list.reload();
    } catch (caught) {
      setNotice({ text: readFormError(caught).message ?? "This could not be done. Please try again.", tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {notice && (
        <Notice tone={notice.tone} onClose={() => setNotice(undefined)}>
          {notice.text}
        </Notice>
      )}
      <Loaded state={list} what="The list">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty title="Every sale has been deducted" text={`Nothing sold at ${outletName} is waiting for a recipe. A dish that is sold with no recipe shows here, so its stock can be put right.`} />
          ) : (
            <>
              <Panel className="mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-ink">
                  <span className="font-semibold">
                    {meta.total} sale{meta.total === 1 ? "" : "s"}
                  </span>{" "}
                  did not take stock. Write the missing recipes, then deduct these sales.
                </p>
                {manages && (
                  <span className="flex shrink-0 gap-2">
                    <Link href="/recipes" className="inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
                      Write recipes
                    </Link>
                    <Button loading={busy} onClick={() => void retry()}>
                      Deduct now
                    </Button>
                  </span>
                )}
              </Panel>
              <Table
                label="Sales not deducted"
                head={
                  <>
                    <th scope="col" className={th}>
                      Dish
                    </th>
                    <th scope="col" className={thRight}>
                      Sold
                    </th>
                    <th scope="col" className={th}>
                      Bill
                    </th>
                    <th scope="col" className={th}>
                      Why
                    </th>
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className={cn(td, "font-medium text-ink")}>{row.name ?? "A dish"}</td>
                    <td className={tdRight}>{row.quantity ?? ""}</td>
                    <td className={cn(td, "text-ink")}>
                      {row.invoiceNumber ?? "—"}
                      <span className="block text-xs text-muted">{whenText(row.createdAt)}</span>
                    </td>
                    <td className={td}>
                      {row.status === "no_recipe" ? <Badge tone="danger">No recipe</Badge> : <Badge tone="warning">Failed</Badge>}
                      {row.status !== "no_recipe" && row.problem && <span className="mt-0.5 block max-w-xs text-xs text-muted">{row.problem}</span>}
                    </td>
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

export function DeductionsPage() {
  return (
    <RecipesPage tab="deductions" title="Not deducted" description="Sales that took nothing from stock, because the dish had no recipe or something went wrong.">
      {(outlet) => <Deductions outletId={outlet.id} outletName={outlet.name} />}
    </RecipesPage>
  );
}
