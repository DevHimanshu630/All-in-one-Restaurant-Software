"use client";

import { Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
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
import { type DraftLine, emptyLine, lineAmount, type LineProblems, LinesEditor, withoutProblems, lineTax, readLines, serverLineProblems } from "./lines";
import { Empty, InventoryPage, Loaded, Notice, Pager, Panel, type Period, PeriodFilter, periodProblem, SearchBox, Table, td, tdRight, th, thRight, useDebounced, useLoad } from "./shared";

function PurchaseForm({ outletId, outletName, onSaved, onClose }: { outletId: string; outletName: string; onSaved: (purchase: Purchase) => void; onClose: () => void }) {
  const [supplierName, setSupplierName] = useState("");
  const [supplierGstin, setSupplierGstin] = useState("");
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
        supplierName: supplierName.trim() || undefined,
        supplierGstin: supplierGstin.trim() || undefined,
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
          <TextField label="Supplier" optional value={supplierName} onChange={(event) => setSupplierName(event.target.value)} maxLength={80} placeholder="For example the local market" />
          <TextField label="Supplier GSTIN" optional value={supplierGstin} onChange={(event) => setSupplierGstin(event.target.value.toUpperCase())} error={fields.supplierGstin} maxLength={15} />
          <TextField label="Bill number" optional value={billNumber} onChange={(event) => setBillNumber(event.target.value)} maxLength={40} />
          <TextField label="Bill date" type="date" value={billDate} max={istDate()} onChange={(event) => setBillDate(event.target.value)} error={fields.billDate} />
        </div>
        <LinesEditor lines={lines} onChange={setLines} onTouch={(key, names) => setProblems((old) => withoutProblems(old, key, names))} problems={problems} price="required" gst />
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
