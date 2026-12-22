"use client";

import { Plus } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { can, readFormError } from "@/lib/auth";
import { istDate } from "@/lib/bills";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { cancelPurchase, createPurchase, dateText, enteredText, getPurchase, listPurchases, type Purchase } from "@/lib/inventory";
import { formatInr } from "@/lib/money";
import { listActiveSuppliers, type Supplier } from "@/lib/purchasing";
import { type DraftLine, emptyLine, lineAmount, type LineProblems, LinesEditor, withoutProblems, lineTax, readLines, serverLineProblems } from "./lines";
import { Empty, InventoryPage, Loaded, Notice, Pager, Panel, type Period, PeriodFilter, periodProblem, SearchBox, Table, td, tdRight, th, thRight, useDebounced, useLoad } from "./shared";

/**
 * The supplier of a purchase: one from the supplier list, or a name typed in
 * for a one-off buy such as the local market. Without access to the list it
 * is a plain text box.
 */
function SupplierBox({ suppliers, text, picked, onText, onPick }: { suppliers: Supplier[]; text: string; picked: Supplier | undefined; onText: (text: string) => void; onPick: (supplier: Supplier) => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const wanted = text.trim().toLowerCase();
  const options = picked ? [] : suppliers.filter((supplier) => wanted === "" || `${supplier.name} ${supplier.code}`.toLowerCase().includes(wanted)).slice(0, 8);
  const showing = open && options.length > 0;

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const pick = (supplier: Supplier) => {
    onPick(supplier);
    setOpen(false);
  };
  return (
    <div ref={box} className="relative">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink">
        Supplier<span className="font-normal text-muted"> (optional)</span>
      </label>
      <div className="flex h-11 items-center rounded-control border border-line bg-surface transition-colors focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand hover:border-muted/60">
        <input
          id={id}
          role={suppliers.length > 0 ? "combobox" : undefined}
          aria-expanded={suppliers.length > 0 ? showing : undefined}
          aria-controls={suppliers.length > 0 ? `${id}-list` : undefined}
          aria-autocomplete={suppliers.length > 0 ? "list" : undefined}
          aria-describedby={`${id}-hint`}
          autoComplete="off"
          maxLength={80}
          value={text}
          placeholder={suppliers.length > 0 ? "Choose from the list, or type a name" : "For example the local market"}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            onText(event.target.value);
            setOpen(true);
            setCursor(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && options.length > 0) {
              event.preventDefault();
              setOpen(true);
              setCursor((at) => Math.min(at + 1, options.length - 1));
            } else if (event.key === "ArrowUp" && showing) {
              event.preventDefault();
              setCursor((at) => Math.max(at - 1, 0));
            } else if (event.key === "Enter" && showing && options[cursor]) {
              event.preventDefault();
              pick(options[cursor]);
            } else if (event.key === "Escape" && showing) {
              event.stopPropagation();
              setOpen(false);
            }
          }}
          className="h-full min-w-0 flex-1 rounded-control bg-transparent px-3 text-[15px] text-ink outline-none placeholder:text-muted/70"
        />
      </div>
      <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">
        {picked ? `From your supplier list · ${picked.code}` : suppliers.length > 0 && text.trim() !== "" ? "Not in your supplier list: saved as a name only." : suppliers.length > 0 ? "A name not in the list is saved as typed." : "\u00a0"}
      </p>
      {showing && (
        <ul id={`${id}-list`} role="listbox" aria-label="Suppliers" className="absolute inset-x-0 top-[4.5rem] z-30 max-h-64 overflow-y-auto rounded-control border border-line bg-surface p-1 shadow-lg shadow-ink/10">
          {options.map((supplier, index) => (
            <li key={supplier.id} role="option" aria-selected={index === cursor}>
              <button type="button" onClick={() => pick(supplier)} onPointerEnter={() => setCursor(index)} className={cn("flex w-full items-center justify-between gap-3 rounded-control px-3 py-2 text-left text-sm", index === cursor ? "bg-brand-soft text-brand-strong" : "text-ink")}>
                <span className="min-w-0 truncate font-medium">{supplier.name}</span>
                <span className="shrink-0 text-xs text-muted">
                  {supplier.code}
                  {supplier.gstin ? "" : " · Unregistered"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PurchaseForm({ outletId, outletName, onSaved, onClose }: { outletId: string; outletName: string; onSaved: (purchase: Purchase) => void; onClose: () => void }) {
  const [supplierName, setSupplierName] = useState("");
  const [supplierGstin, setSupplierGstin] = useState("");
  const [supplier, setSupplier] = useState<Supplier>();
  // Someone who may not see the supplier list simply types the name.
  const suppliers = useLoad("purchase-suppliers", (signal) => listActiveSuppliers(signal).catch(() => [] as Supplier[]));
  const [billNumber, setBillNumber] = useState("");
  const [billDate, setBillDate] = useState(istDate());
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() => [emptyLine()]);
  const [problems, setProblems] = useState<LineProblems>({});
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const subtotal = lines.reduce((sum, line) => sum + (lineAmount(line) ?? 0), 0);
  const tax = lines.reduce((sum, line) => sum + lineTax(line), 0);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const { problems: found, ready } = readLines(lines, { price: "required" });
    const own: Record<string, string> = {};
    if (!billDate) own.billDate = "Enter the bill date.";
    else if (billDate > istDate()) own.billDate = "The bill date cannot be in the future.";
    setProblems(found);
    setFields(own);
    setMessage(Object.keys(found).length === 0 && ready.length === 0 ? "Add at least one item." : undefined);
    if (Object.keys(found).length > 0 || Object.keys(own).length > 0 || ready.length === 0) return;
    setBusy(true);
    try {
      const purchase = await createPurchase(outletId, {
        supplierId: supplier?.id,
        supplierName: supplier ? undefined : supplierName.trim() || undefined,
        supplierGstin: supplier ? undefined : supplierGstin.trim() || undefined,
        billNumber: billNumber.trim() || undefined,
        billDate,
        note: note.trim() || undefined,
        lines: ready.map(({ line, item, quantity, pricePaise }) => ({ itemId: item.id, quantity, unit: line.unit, pricePaise, gstRate: Number(line.gst), batchNumber: line.batchNumber.trim() || undefined, expiryOn: line.expiryOn || undefined })),
      });
      onSaved(purchase);
    } catch (caught) {
      const read = readFormError(caught);
      const onLines = serverLineProblems(
        read.fields,
        ready.map((entry) => entry.line),
      );
      setProblems(onLines);
      setFields(read.fields);
      setMessage(read.message ?? (Object.keys(onLines).length === 0 && !read.fields.billDate && !read.fields.supplierGstin ? Object.values(read.fields)[0] : undefined));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      title="Record a purchase"
      description={`Goods bought for ${outletName}. Saving adds them to the stock.`}
      footer={
        <>
          <div className="mr-auto hidden text-sm text-muted sm:block">
            Total <span className="ml-1 text-base font-semibold tabular-nums text-ink">{formatInr(subtotal + tax)}</span>
          </div>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" type="submit" form="purchase-form" loading={busy}>
            Save purchase
          </Button>
        </>
      }
    >
      <form id="purchase-form" onSubmit={(event) => void save(event)} noValidate className="space-y-4 pb-1">
        {message && <FormAlert message={message} />}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <SupplierBox
            suppliers={suppliers.data ?? []}
            text={supplierName}
            picked={supplier}
            onText={(text) => {
              setSupplierName(text);
              // Typing over a chosen supplier lets go of it.
              if (supplier) {
                setSupplier(undefined);
                setSupplierGstin("");
              }
            }}
            onPick={(chosen) => {
              setSupplier(chosen);
              setSupplierName(chosen.name);
              setSupplierGstin(chosen.gstin ?? "");
              setFields((old) => ({ ...old, supplierGstin: "", supplierId: "" }));
            }}
          />
          <TextField label="Supplier GSTIN" optional={!supplier} value={supplier && !supplier.gstin ? "Unregistered" : supplierGstin} readOnly={supplier !== undefined} onChange={(event) => setSupplierGstin(event.target.value.toUpperCase())} error={fields.supplierGstin || fields.supplierId || undefined} maxLength={15} />
          <TextField label="Bill number" optional value={billNumber} onChange={(event) => setBillNumber(event.target.value)} maxLength={40} />
          <TextField label="Bill date" type="date" value={billDate} max={istDate()} onChange={(event) => setBillDate(event.target.value)} error={fields.billDate} />
        </div>
        <LinesEditor lines={lines} onChange={setLines} onTouch={(key, names) => (setProblems((old) => withoutProblems(old, key, names)), setMessage(undefined))} problems={problems} price="required" gst />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
          <TextField label="Note" optional value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} />
          <dl className="space-y-1 rounded-control border border-line bg-canvas/50 p-3 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Before GST</dt>
              <dd className="tabular-nums text-ink">{formatInr(subtotal)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">GST</dt>
              <dd className="tabular-nums text-ink">{formatInr(tax)}</dd>
            </div>
            <div className="flex justify-between gap-3 border-t border-line pt-1 font-semibold">
              <dt className="text-ink">Total</dt>
              <dd className="tabular-nums text-ink">{formatInr(subtotal + tax)}</dd>
            </div>
          </dl>
        </div>
        <p className="text-sm text-muted">Enter prices before GST. A saved purchase cannot be edited: if something is wrong, cancel it and record it again.</p>
      </form>
    </Dialog>
  );
}

function PurchaseDetail({ purchaseId, onChanged, onClose }: { purchaseId: string; onChanged: (text: string) => void; onClose: () => void }) {
  const { session } = useSession();
  const detail = useLoad(`purchase:${purchaseId}`, (signal) => getPurchase(purchaseId, signal));
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const purchase = detail.data;

  const cancel = async () => {
    if (reason.trim().length < 3) return setError("Enter a reason.");
    setBusy(true);
    setError(undefined);
    try {
      const done = await cancelPurchase(purchaseId, reason.trim());
      onChanged(`Purchase ${done.number} cancelled. Its stock was taken back out.`);
    } catch (caught) {
      const read = readFormError(caught);
      setError(read.fields.reason ?? read.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={purchase ? `Purchase ${purchase.number}` : "Purchase"}
      description={purchase ? `${purchase.supplierName ?? "No supplier named"} · bill dated ${dateText(purchase.billDate)}${purchase.billNumber ? ` · ${purchase.billNumber}` : ""}` : undefined}
      footer={
        cancelling ? (
          <>
            <Button variant="secondary" size="lg" onClick={() => setCancelling(false)}>
              Keep the purchase
            </Button>
            <Button size="lg" className="bg-danger hover:bg-danger/90" loading={busy} onClick={() => void cancel()}>
              Cancel the purchase
            </Button>
          </>
        ) : (
          <>
            {purchase?.status === "posted" && can(session, "inventory.adjust") && (
              <Button variant="ghost" size="lg" className="text-danger sm:mr-auto" onClick={() => setCancelling(true)}>
                Cancel this purchase
              </Button>
            )}
            <Button size="lg" onClick={onClose}>
              Close
            </Button>
          </>
        )
      }
    >
      <Loaded state={detail} what="The purchase">
        {(loaded) => (
          <div className="space-y-4 pb-1">
            {loaded.status === "cancelled" && (
              <p className="rounded-control border border-danger/25 bg-danger-soft p-3 text-sm text-ink">
                Cancelled by {loaded.cancelledBy ?? "someone"} on {loaded.cancelledAt ? whenText(loaded.cancelledAt) : ""}: {loaded.cancelReason}
              </p>
            )}
            {cancelling && <TextField label="Why is it being cancelled?" value={reason} onChange={(event) => setReason(event.target.value)} error={error} maxLength={200} autoFocus hint="The stock it added is taken back out. This is recorded with your name." />}
            <ul aria-label="Items bought" className="divide-y divide-line rounded-control border border-line">
              {(loaded.lines ?? []).map((line) => (
                <li key={line.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">{line.itemName}</span>
                    <span className="block text-xs text-muted">
                      {enteredText(line.enteredQuantity, line.enteredUnit)} at {formatInr(line.pricePaise)}
                      {line.gstRate > 0 ? ` · GST ${line.gstRate}%` : ""}
                      {line.batchNumber ? ` · batch ${line.batchNumber}` : ""}
                      {line.expiryOn ? ` · expires ${dateText(line.expiryOn)}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 font-medium tabular-nums text-ink">{formatInr(line.amountPaise)}</span>
                </li>
              ))}
            </ul>
            <dl className="ml-auto max-w-xs space-y-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Before GST</dt>
                <dd className="tabular-nums text-ink">{formatInr(loaded.subtotalPaise)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">GST</dt>
                <dd className="tabular-nums text-ink">{formatInr(loaded.taxPaise)}</dd>
              </div>
              <div className="flex justify-between gap-3 border-t border-line pt-1 font-semibold">
                <dt className="text-ink">Total</dt>
                <dd className="tabular-nums text-ink">{formatInr(loaded.totalPaise)}</dd>
              </div>
            </dl>
            <p className="text-xs text-muted">
              Recorded by {loaded.createdBy ?? "someone"} on {whenText(loaded.createdAt)}
              {loaded.supplierGstin ? ` · GSTIN ${loaded.supplierGstin}` : ""}
              {loaded.note ? ` · ${loaded.note}` : ""}
            </p>
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}

function Purchases({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const manages = can(session, "inventory.manage");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [period, setPeriod] = useState<Period>({ from: "", to: "" });
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const query = useDebounced(search);
  const bad = periodProblem(period);
  const purchases = useLoad(`purchases:${outletId}:${query}:${status}:${bad ? "" : `${period.from}:${period.to}`}:${page}`, (signal) => listPurchases(outletId, { page, pageSize: 20, search: query || undefined, status: status || undefined, from: period.from || undefined, to: period.to || undefined }, signal));
  const filtered = query !== "" || status !== "" || period.from !== "" || period.to !== "";

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      <Panel className="mb-4 space-y-3 p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_12rem] md:items-end">
          <SearchBox
            label="Search purchases"
            placeholder="Supplier or bill number"
            value={search}
            onChange={(value) => {
              setSearch(value);
              setPage(1);
            }}
          />
          <SelectField
            label="Show"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All purchases</option>
            <option value="posted">Not cancelled</option>
            <option value="cancelled">Cancelled</option>
          </SelectField>
        </div>
        <PeriodFilter
          value={period}
          onChange={(next) => {
            setPeriod(next);
            setPage(1);
          }}
        />
      </Panel>
      {manages && (
        <div className="mb-3 flex justify-end">
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-4" />
            Record a purchase
          </Button>
        </div>
      )}
      <Loaded state={purchases} what="The purchases">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty title={filtered ? "No purchases found" : `No purchases at ${outletName} yet`} text={filtered ? "Try another period, or change a filter." : "Record what you buy, and the stock goes up by itself."} action={!filtered && manages ? <Button onClick={() => setAdding(true)}>Record the first purchase</Button> : undefined} />
          ) : (
            <>
              <Table
                label="Purchases"
                head={
                  <>
                    <th scope="col" className={th}>
                      Purchase
                    </th>
                    <th scope="col" className={th}>
                      Supplier
                    </th>
                    <th scope="col" className={th}>
                      Bill date
                    </th>
                    <th scope="col" className={thRight}>
                      Items
                    </th>
                    <th scope="col" className={thRight}>
                      Total
                    </th>
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={row.id} className="cursor-pointer hover:bg-canvas/50" onClick={() => setOpen(row.id)}>
                    <td className={td}>
                      <button type="button" onClick={() => setOpen(row.id)} className="font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                        Purchase {row.number}
                      </button>
                      <span className="block text-xs text-muted">
                        {whenText(row.createdAt)}
                        {row.createdBy ? ` · ${row.createdBy}` : ""}
                      </span>
                    </td>
                    <td className={cn(td, "text-ink")}>
                      {row.supplierName ?? <span className="text-muted">Not named</span>}
                      {row.billNumber && <span className="block text-xs text-muted">Bill {row.billNumber}</span>}
                    </td>
                    <td className={cn(td, "whitespace-nowrap text-ink")}>{dateText(row.billDate)}</td>
                    <td className={tdRight}>{row.lineCount}</td>
                    <td className={tdRight}>
                      <span className={cn("font-medium", row.status === "cancelled" ? "text-muted line-through" : "text-ink")}>{formatInr(row.totalPaise)}</span>
                      {row.status === "cancelled" && (
                        <span className="mt-0.5 block">
                          <Badge tone="danger">Cancelled</Badge>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
              <Pager meta={meta} shown={rows.length} onPage={setPage} />
            </>
          )
        }
      </Loaded>
      {adding && (
        <PurchaseForm
          outletId={outletId}
          outletName={outletName}
          onClose={() => setAdding(false)}
          onSaved={(purchase) => {
            setAdding(false);
            setNotice(`Purchase ${purchase.number} saved. ${purchase.lineCount} item${purchase.lineCount === 1 ? " was" : "s were"} added to the stock.`);
            setPage(1);
            purchases.reload();
          }}
        />
      )}
      {open && (
        <PurchaseDetail
          purchaseId={open}
          onClose={() => setOpen(undefined)}
          onChanged={(text) => {
            setOpen(undefined);
            setNotice(text);
            purchases.reload();
          }}
        />
      )}
    </>
  );
}

export function PurchasesPage() {
  return (
    <InventoryPage tab="purchases" title="Purchases" description={(outlet) => (outlet ? `Goods bought for ${outlet.name} without a purchase order.` : "Goods bought without a purchase order.")}>
      {(outlet) => <Purchases outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}
