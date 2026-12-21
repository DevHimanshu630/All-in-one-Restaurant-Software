"use client";

import { AlertTriangle, CalendarClock, PackageX } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { can, readFormError } from "@/lib/auth";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { baseText, BIG_UNIT, type Category, dateText, daysText, defaultUnit, enteredText, getAlerts, getStock, listCategories, listStock, parseQuantity, plainNumber, setLevels, type StockRow } from "@/lib/inventory";
import { useOutletEvents } from "@/lib/live";
import { formatInr } from "@/lib/money";
import { Empty, InventoryPage, inventoryHome, Loaded, Notice, Pager, Panel, Quantity, SearchBox, Table, td, tdRight, th, thRight, useDebounced, useLoad } from "./shared";

/** Categories as dropdown options, children indented under their parent. */
export function CategoryOptions({ categories, activeOnly = false }: { categories: Category[]; activeOnly?: boolean }) {
  return (
    <>
      {categories
        .filter((category) => !activeOnly || category.status === "active")
        .map((category) => (
          <option key={category.id} value={category.id}>
            {category.parentName ? `${category.parentName} › ${category.name}` : category.name}
          </option>
        ))}
    </>
  );
}

function ItemDetail({ outletId, itemId, onClose }: { outletId: string; itemId: string; onClose: () => void }) {
  const detail = useLoad(`${outletId}:${itemId}`, (signal) => getStock(outletId, itemId, signal));
  const item = detail.data;
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={item ? item.name : "Item"}
      description={item ? `${item.code} · ${item.categoryName}` : undefined}
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Close
          </Button>
          <Link href={`/inventory/movements?itemId=${itemId}`} className="inline-flex h-11 items-center justify-center rounded-control bg-brand px-5 text-[15px] font-medium text-on-brand hover:bg-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
            See every movement
          </Link>
        </>
      }
    >
      <Loaded state={detail} what="The item">
        {(stock) => (
          <div className="space-y-5 pb-1">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "In stock", value: baseText(stock.quantity, stock.baseUnit), note: stock.purchaseUnit && stock.purchaseQuantity !== null ? enteredText(stock.purchaseQuantity, stock.purchaseUnit.label) : undefined, alert: stock.low },
                { label: "Minimum", value: stock.minLevel === null ? "Not set" : baseText(stock.minLevel, stock.baseUnit), note: stock.reorderQuantity !== null ? `Reorder ${baseText(stock.reorderQuantity, stock.baseUnit)}` : undefined },
                ...(stock.unitCostPaise !== null ? [{ label: `Cost per ${BIG_UNIT[stock.baseUnit].label}`, value: formatInr(Math.round(stock.unitCostPaise)), note: "Average of purchases" }] : []),
                ...(stock.valuePaise !== null ? [{ label: "Value", value: formatInr(stock.valuePaise), note: "Without GST" }] : []),
              ].map((fact) => (
                <div key={fact.label} className={cn("rounded-control border p-3", "alert" in fact && fact.alert ? "border-warning/40 bg-warning-soft" : "border-line bg-canvas/50")}>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">{fact.label}</dt>
                  <dd className="mt-1 font-semibold tabular-nums text-ink">{fact.value}</dd>
                  {fact.note && <dd className="text-xs text-muted">{fact.note}</dd>}
                </div>
              ))}
            </dl>

            {stock.trackBatches && (
              <section aria-label="Batches">
                <h3 className="mb-2 text-sm font-semibold text-ink">Batches</h3>
                {stock.batches.length === 0 && stock.looseQuantity === 0 ? (
                  <p className="text-sm text-muted">No batch holds stock right now.</p>
                ) : (
                  <ul className="divide-y divide-line rounded-control border border-line">
                    {stock.batches.map((batch) => (
                      <li key={batch.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <span className="min-w-0">
                          <span className="block font-medium text-ink">{batch.batchNumber}</span>
                          <span className="block text-xs text-muted">
                            Received {dateText(batch.receivedOn)}
                            {batch.expiryOn && batch.daysLeft !== null ? ` · ${batch.daysLeft < 0 ? "expired" : "expires"} ${dateText(batch.expiryOn)} (${daysText(batch.daysLeft)})` : ""}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          {batch.state !== "ok" && <Badge tone={batch.state === "expired" ? "danger" : "warning"}>{batch.state === "expired" ? "Expired" : "Expiring soon"}</Badge>}
                          <span className="font-medium tabular-nums text-ink">{baseText(batch.quantity, batch.baseUnit)}</span>
                        </span>
                      </li>
                    ))}
                    {stock.looseQuantity !== 0 && (
                      <li className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <span className="min-w-0">
                          <span className="block font-medium text-ink">In no batch</span>
                          <span className="block text-xs text-muted">{stock.looseQuantity > 0 ? "Found in a count or added by an adjustment." : "Sold when no batch had stock. A stock count will settle it."}</span>
                        </span>
                        <span className="font-medium tabular-nums text-ink">{baseText(stock.looseQuantity, stock.baseUnit)}</span>
                      </li>
                    )}
                  </ul>
                )}
              </section>
            )}

            {stock.prices.length > 0 && (
              <section aria-label="Purchase prices">
                <h3 className="mb-2 text-sm font-semibold text-ink">Last purchase prices</h3>
                <ul className="divide-y divide-line rounded-control border border-line">
                  {stock.prices.map((price) => (
                    <li key={price.at} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                      <span className="min-w-0 truncate text-muted">
                        {whenText(price.at)}
                        {price.supplierName ? ` · ${price.supplierName}` : ""}
                      </span>
                      <span className="shrink-0 font-medium tabular-nums text-ink">
                        {formatInr(price.pricePaise)} per {price.unit}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}

/** Minimum level and reorder quantity of every row on the page, edited together. */
function LevelsEditor({ outletId, rows, onDone }: { outletId: string; rows: StockRow[]; onDone: (saved: number | undefined) => void }) {
  const unitOf = (row: StockRow) => row.units.find((unit) => unit.value === defaultUnit(row)) ?? row.units[0];
  const shown = (value: number | null, row: StockRow) => (value === null ? "" : String(Math.round((value / unitOf(row).factor) * 1000) / 1000));
  const [draft, setDraft] = useState<Record<string, { min: string; reorder: string }>>(() => Object.fromEntries(rows.map((row) => [row.itemId, { min: shown(row.minLevel, row), reorder: shown(row.reorderQuantity, row) }])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const problems: Record<string, string> = {};
    const levels: Parameters<typeof setLevels>[1] = [];
    for (const row of rows) {
      const entry = draft[row.itemId];
      const before = { min: shown(row.minLevel, row), reorder: shown(row.reorderQuantity, row) };
      if (entry.min.trim() === before.min && entry.reorder.trim() === before.reorder) continue;
      const min = entry.min.trim() === "" ? null : parseQuantity(entry.min);
      const reorder = entry.reorder.trim() === "" ? null : parseQuantity(entry.reorder);
      if (min === undefined || reorder === undefined) problems[row.itemId] = "Enter a number with at most 3 decimals.";
      else if (min === null && reorder !== null) problems[row.itemId] = "Enter the minimum this reorder quantity belongs to.";
      else levels.push({ itemId: row.itemId, minLevel: min, reorderQuantity: reorder, unit: unitOf(row).value });
    }
    setErrors(problems);
    setMessage(undefined);
    if (Object.keys(problems).length > 0) return;
    if (levels.length === 0) return onDone(undefined);
    setBusy(true);
    try {
      const { updated } = await setLevels(outletId, levels);
      onDone(updated);
    } catch (error) {
      setMessage(readFormError(error).message ?? "The levels could not be saved. Check the numbers and try again.");
    } finally {
      setBusy(false);
    }
  };

  const input = "h-10 w-24 rounded-control border border-line bg-surface px-2.5 text-right text-sm tabular-nums text-ink focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand";
  return (
    <>
      {message && (
        <div className="mb-4">
          <FormAlert message={message} />
        </div>
      )}
      <Table
        label="Minimum levels"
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
              Reorder quantity
            </th>
          </>
        }
      >
        {rows.map((row) => {
          const unit = unitOf(row);
          const change = (key: "min" | "reorder", value: string) => setDraft((old) => ({ ...old, [row.itemId]: { ...old[row.itemId], [key]: value } }));
          return (
            <tr key={row.itemId}>
              <td className={td}>
                <span className="block font-medium text-ink">{row.name}</span>
                <span className="block text-xs text-muted">{row.code}</span>
                {errors[row.itemId] && (
                  <span role="alert" className="block text-xs text-danger">
                    {errors[row.itemId]}
                  </span>
                )}
              </td>
              <td className={tdRight}>
                <Quantity value={row.quantity} unit={row.baseUnit} />
              </td>
              {(["min", "reorder"] as const).map((key) => (
                <td key={key} className={tdRight}>
                  <span className="inline-flex items-center gap-2">
                    <input inputMode="decimal" aria-label={`${key === "min" ? "Minimum" : "Reorder quantity"} of ${row.name}, in ${unit.label}`} value={draft[row.itemId][key]} placeholder="None" onChange={(event) => change(key, event.target.value)} aria-invalid={errors[row.itemId] ? true : undefined} className={cn(input, errors[row.itemId] && "border-danger")} />
                    <span className="w-8 text-left text-xs text-muted">{unit.label}</span>
                  </span>
                </td>
              ))}
            </tr>
          );
        })}
      </Table>
      <div className="sticky bottom-0 -mx-4 mt-4 flex flex-col-reverse gap-2 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:mx-0 sm:flex-row sm:justify-end sm:rounded-card sm:border sm:bg-surface">
        <Button variant="secondary" size="lg" onClick={() => onDone(undefined)}>
          Cancel
        </Button>
        <Button size="lg" loading={busy} onClick={() => void save()}>
          Save levels
        </Button>
      </div>
    </>
  );
}

function Stock({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const manages = can(session, "inventory.manage");
  const costs = can(session, "inventory.costs");
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [low, setLow] = useState(false);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string>();
  const query = useDebounced(search);
  const categories = useLoad("categories", listCategories);
  const alerts = useLoad(`alerts:${outletId}`, (signal) => getAlerts(outletId, signal));
  const stock = useLoad(`stock:${outletId}:${query}:${categoryId}:${low}:${page}`, (signal) => listStock(outletId, { page, search: query, categoryId, low }, signal));

  // Another screen changed the stock: show it without a refresh.
  useOutletEvents(outletId, (event) => {
    if (event.topic === "inventory") {
      alerts.reload();
      if (!editing) stock.reload();
    }
  });

  const summary = alerts.data;
  const filtered = query !== "" || categoryId !== "" || low;
  const cards = summary
    ? [
        { key: "low", label: "Low stock", count: summary.lowStock.length, icon: PackageX, text: "At or below the minimum", onClick: () => (setLow(true), setPage(1)), tone: "warning" as const },
        { key: "soon", label: "Expiring soon", count: summary.expiringSoon, icon: CalendarClock, text: `Within ${summary.warningDays} days`, href: "/inventory/expiry", tone: "warning" as const },
        { key: "expired", label: "Expired", count: summary.expired, icon: AlertTriangle, text: "To be written off", href: "/inventory/expiry", tone: "danger" as const },
      ]
    : [];

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      {cards.length > 0 && !editing && (
        <ul aria-label="Needs attention" className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
          {cards.map((card) => {
            const body = (
              <>
                <span className={cn("hidden size-10 shrink-0 items-center justify-center rounded-full sm:flex", card.count === 0 ? "bg-canvas text-muted" : card.tone === "danger" ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning")}>
                  <card.icon aria-hidden className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm text-muted">{card.label}</span>
                  <span className={cn("block text-xl font-semibold tabular-nums", card.count === 0 ? "text-ink" : card.tone === "danger" ? "text-danger sm:text-ink" : "text-warning sm:text-ink")}>{card.count}</span>
                  <span className="hidden text-xs text-muted sm:block">{card.count === 0 ? "Nothing right now" : card.text}</span>
                </span>
              </>
            );
            const frame = "flex h-full w-full items-center gap-3 rounded-card border border-line bg-surface p-3 text-left sm:p-4 hover:border-muted/50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand";
            return (
              <li key={card.key}>
                {card.href ? (
                  <Link href={card.href} className={frame}>
                    {body}
                  </Link>
                ) : (
                  <button type="button" onClick={card.onClick} className={frame}>
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!editing && (
        <Panel className="mb-4 grid grid-cols-1 gap-3 p-4 md:grid-cols-[minmax(0,1fr)_14rem_auto] md:items-end">
          <SearchBox
            label="Search stock"
            placeholder="Item name or code"
            value={search}
            onChange={(value) => {
              setSearch(value);
              setPage(1);
            }}
          />
          <SelectField
            label="Category"
            value={categoryId}
            onChange={(event) => {
              setCategoryId(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All categories</option>
            <CategoryOptions categories={categories.data ?? []} />
          </SelectField>
          <label className="flex h-11 cursor-pointer items-center gap-2.5 rounded-control border border-line px-3 text-sm font-medium text-ink has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand">
            <input
              type="checkbox"
              checked={low}
              onChange={(event) => {
                setLow(event.target.checked);
                setPage(1);
              }}
              className="size-4 accent-brand"
            />
            Low stock only
          </label>
        </Panel>
      )}

      <Loaded state={stock} what="The stock">
        {({ data: rows, meta }) =>
          editing ? (
            <LevelsEditor
              outletId={outletId}
              rows={rows}
              onDone={(saved) => {
                setEditing(false);
                if (saved !== undefined) {
                  setNotice(saved === 0 ? "Nothing changed." : `Minimum levels saved for ${saved} item${saved === 1 ? "" : "s"}.`);
                  stock.reload();
                  alerts.reload();
                }
              }}
            />
          ) : rows.length === 0 ? (
            filtered ? (
              <Empty title={low ? "Nothing is low on stock" : "No items found"} text={low ? "Every item with a minimum level is above it." : "Try another name, or change a filter."} />
            ) : (
              <Empty
                title={`No stock at ${outletName} yet`}
                text="Add the items you keep, then enter the stock you already have on the shelves."
                action={
                  manages ? (
                    <>
                      <Link href="/inventory/items" className="inline-flex h-10 items-center rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong">
                        Add items
                      </Link>
                      <Link href="/inventory/opening" className="inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
                        Enter opening stock
                      </Link>
                    </>
                  ) : undefined
                }
              />
            )
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted">Stock comes only from purchases, counts and other entries. It cannot be typed in here.</p>
                {manages && (
                  <Button variant="secondary" onClick={() => setEditing(true)}>
                    Set minimum levels
                  </Button>
                )}
              </div>
              <Table
                label={`Stock at ${outletName}`}
                head={
                  <>
                    <th scope="col" className={th}>
                      Item
                    </th>
                    <th scope="col" className={thRight}>
                      In stock
                    </th>
                    <th scope="col" className={thRight}>
                      In purchase unit
                    </th>
                    <th scope="col" className={thRight}>
                      Minimum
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
                  <tr key={row.itemId} className={cn("cursor-pointer hover:bg-canvas/50", row.low && "bg-warning-soft/40")} onClick={() => setOpen(row.itemId)}>
                    <td className={td}>
                      <button type="button" onClick={() => setOpen(row.itemId)} className="text-left font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                        {row.name}
                      </button>
                      <span className="block text-xs text-muted">
                        {row.code} · {row.categoryName}
                      </span>
                    </td>
                    <td className={tdRight}>
                      <span className="inline-flex items-start gap-2">
                        {row.low && <Badge tone="warning">Low</Badge>}
                        {row.quantity < 0 && <Badge tone="danger">Below zero</Badge>}
                        <Quantity value={row.quantity} unit={row.baseUnit} className={row.quantity < 0 ? "text-danger" : "text-ink"} />
                      </span>
                    </td>
                    <td className={cn(tdRight, "text-muted")}>{row.purchaseUnit && row.purchaseQuantity !== null && row.purchaseUnit.factor !== 1 ? enteredText(row.purchaseQuantity, row.purchaseUnit.label) : "—"}</td>
                    <td className={cn(tdRight, "text-muted")}>{row.minLevel === null ? "—" : baseText(row.minLevel, row.baseUnit)}</td>
                    {costs && <td className={tdRight}>{row.valuePaise === null ? "—" : formatInr(row.valuePaise)}</td>}
                  </tr>
                ))}
              </Table>
              <Pager meta={meta} shown={rows.length} onPage={setPage} />
            </>
          )
        }
      </Loaded>
      {open && <ItemDetail outletId={outletId} itemId={open} onClose={() => setOpen(undefined)} />}
    </>
  );
}

export function StockPage() {
  const { session } = useSession();
  const router = useRouter();
  // The kitchen comes here only to record wastage.
  const elsewhere = can(session, "inventory.view") ? undefined : inventoryHome(session);
  useEffect(() => {
    if (elsewhere) router.replace(elsewhere);
  }, [elsewhere, router]);
  if (elsewhere) return null;
  return (
    <InventoryPage
      tab="stock"
      title="Inventory"
      description={(outlet) => (outlet ? `What ${outlet.name} has in stock right now.` : "What is in stock right now.")}
      action={() =>
        can(session, "inventory.manage") ? (
          <Link href="/inventory/opening" className="inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
            Opening stock
          </Link>
        ) : null
      }
    >
      {(outlet) => <Stock outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}

/** How many of something, in words: "3 items". */
export const countText = (count: number, word: string) => `${plainNumber(count)} ${word}${count === 1 ? "" : "s"}`;
