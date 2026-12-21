"use client";

import { Plus } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { can, readFormError } from "@/lib/auth";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { baseText, type Batch, createAdjustment, createReason, createWastage, dateText, defaultUnit, enteredText, getStock, type Item, listBatches, listEntries, listReasons, parseQuantity, reverseWastage, type StockEntry, updateReason, type WastageReason } from "@/lib/inventory";
import { formatInr } from "@/lib/money";
import { Empty, InventoryPage, ItemPicker, Loaded, Notice, Pager, Panel, type Period, PeriodFilter, periodProblem, QuantityField, Table, td, tdRight, th, thRight, useLoad } from "./shared";

// --- Wastage ---------------------------------------------------------------------

function WastageForm({ outletId, reasons, onSaved, onClose }: { outletId: string; reasons: WastageReason[]; onSaved: (entry: StockEntry) => void; onClose: () => void }) {
  const [item, setItem] = useState<Item>();
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("");
  const [reasonId, setReasonId] = useState("");
  const [note, setNote] = useState("");
  const [batchId, setBatchId] = useState("");
  const [batches, setBatches] = useState<Batch[]>([]);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The software uses these itself; a person picks a reason of their own.
  const choices = reasons.filter((reason) => reason.status === "active" && reason.name !== "Short received in transfer");

  useEffect(() => {
    if (!item?.trackBatches) return;
    const controller = new AbortController();
    listBatches(outletId, { itemId: item.id }, controller.signal)
      .then(setBatches)
      .catch(() => undefined);
    return () => controller.abort();
  }, [item, outletId]);

  const clear = (key: string) => setFields((old) => (key in old ? Object.fromEntries(Object.entries(old).filter(([name]) => name !== key)) : old));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const amount = parseQuantity(quantity);
    const problems: Record<string, string> = {};
    if (!item) problems.itemId = "Choose an item.";
    if (amount === undefined || amount <= 0) problems.quantity = quantity.trim() === "" ? "Enter a quantity." : "Enter a number above 0, with at most 3 decimals.";
    if (!reasonId) problems.reasonId = "Choose a reason.";
    setFields(problems);
    setMessage(undefined);
    if (!item || amount === undefined || Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      onSaved(await createWastage(outletId, { itemId: item.id, quantity: amount, unit, reasonId, note: note.trim() || undefined, batchId: batchId || null }));
    } catch (caught) {
      const read = readFormError(caught);
      setFields({ ...read.fields, quantity: read.fields.quantity ?? read.fields.unit });
      setMessage(read.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title="Record wastage"
      description="Stock that was spoiled, spilled, damaged or thrown away. It is taken out of the stock."
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" type="submit" form="wastage-form" loading={busy}>
            Record wastage
          </Button>
        </>
      }
    >
      <form id="wastage-form" onSubmit={(event) => void save(event)} noValidate className="space-y-4 pb-1">
        {message && <FormAlert message={message} />}
        <ItemPicker
          label="Item"
          value={item}
          error={fields.itemId}
          autoFocus
          onPick={(picked) => {
            setItem(picked);
            clear("itemId");
            setUnit(picked ? defaultUnit(picked) : "");
            setBatchId("");
            setBatches([]);
          }}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <QuantityField label="Quantity wasted" value={quantity} onChange={(value) => (setQuantity(value), clear("quantity"))} unit={unit} units={item?.units ?? []} onUnit={setUnit} error={fields.quantity} disabled={!item} />
          <SelectField label="Reason" value={reasonId} onChange={(event) => (setReasonId(event.target.value), clear("reasonId"))} error={fields.reasonId}>
            <option value="">Choose a reason</option>
            {choices.map((reason) => (
              <option key={reason.id} value={reason.id}>
                {reason.name}
              </option>
            ))}
          </SelectField>
        </div>
        {item?.trackBatches && (
          <SelectField label="Batch" value={batchId} onChange={(event) => setBatchId(event.target.value)} error={fields.batchId} hint="Left on automatic, the batch that expires first is used.">
            <option value="">Automatic</option>
            {batches.map((batch) => (
              <option key={batch.id} value={batch.id}>
                {batch.batchNumber} · {baseText(batch.quantity, batch.baseUnit)}
                {batch.expiryOn ? ` · ${batch.state === "expired" ? "expired" : "expires"} ${dateText(batch.expiryOn)}` : ""}
              </option>
            ))}
          </SelectField>
        )}
        <TextField label="Note" optional value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} placeholder="What happened?" />
      </form>
    </Dialog>
  );
}

function ReasonsDialog({ reasons, onChanged, onClose }: { reasons: WastageReason[]; onChanged: (reasons: WastageReason[]) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<WastageReason[]>) => {
    setBusy(true);
    setError(undefined);
    try {
      onChanged(await work());
      setName("");
    } catch (caught) {
      const read = readFormError(caught);
      setError(read.fields.name ?? read.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Wastage reasons"
      description="The reasons staff choose from when they record wastage."
      footer={
        <Button size="lg" onClick={onClose}>
          Done
        </Button>
      }
    >
      <form
        noValidate
        className="flex items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim().length < 2) return setError("Enter at least 2 characters.");
          void run(() => createReason(name.trim()));
        }}
      >
        <TextField label="New reason" value={name} onChange={(event) => setName(event.target.value)} error={error} maxLength={40} className="min-w-0 flex-1" />
        <Button type="submit" size="lg" loading={busy} className="mt-[26px]">
          Add
        </Button>
      </form>
      <ul aria-label="Reasons" className="mt-4 divide-y divide-line rounded-control border border-line">
        {reasons.map((reason) => (
          <li key={reason.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
            <span className={reason.status === "active" ? "font-medium text-ink" : "text-muted line-through"}>{reason.name}</span>
            {reason.builtIn ? (
              <Badge>Built in</Badge>
            ) : (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => updateReason(reason.id, { status: reason.status === "active" ? "inactive" : "active" }))}>
                {reason.status === "active" ? "Switch off" : "Switch on"}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function ReverseDialog({ entry, onDone, onClose }: { entry: StockEntry; onDone: (entry: StockEntry) => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (reason.trim().length < 3) return setError("Enter a reason.");
    setBusy(true);
    setError(undefined);
    try {
      onDone(await reverseWastage(entry.id, reason.trim()));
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
      onClose={onClose}
      title={`Take back wastage ${entry.number}?`}
      description={`${baseText(Math.abs(entry.quantity), entry.baseUnit)} of ${entry.itemName} goes back into the stock. The entry and this correction both stay on record.`}
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Keep it
          </Button>
          <Button size="lg" loading={busy} onClick={() => void submit()}>
            Take it back
          </Button>
        </>
      }
    >
      <TextField label="Why was it wrong?" value={reason} onChange={(event) => setReason(event.target.value)} error={error} maxLength={200} autoFocus />
    </Dialog>
  );
}

function Wastage({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const records = can(session, "inventory.wastage");
  const [period, setPeriod] = useState<Period>({ from: "", to: "" });
  const [reasonId, setReasonId] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(false);
  const [reversing, setReversing] = useState<StockEntry>();
  const [notice, setNotice] = useState<string>();
  const reasons = useLoad("reasons", listReasons);
  const bad = periodProblem(period);
  const entries = useLoad(`wastage:${outletId}:${reasonId}:${bad ? "" : `${period.from}:${period.to}`}:${page}`, (signal) => listEntries(outletId, "wastage", { page, pageSize: 20, reasonId: reasonId || undefined, from: period.from || undefined, to: period.to || undefined }, signal));
  const filtered = reasonId !== "" || period.from !== "" || period.to !== "";
  const costs = can(session, "inventory.costs");

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      <Panel className="mb-4 grid grid-cols-1 gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_14rem] lg:items-end">
        <PeriodFilter
          value={period}
          onChange={(next) => {
            setPeriod(next);
            setPage(1);
          }}
        />
        <SelectField
          label="Reason"
          value={reasonId}
          onChange={(event) => {
            setReasonId(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All reasons</option>
          {(reasons.data ?? []).map((reason) => (
            <option key={reason.id} value={reason.id}>
              {reason.name}
            </option>
          ))}
        </SelectField>
      </Panel>
      <div className="mb-3 flex flex-wrap justify-end gap-2">
        {can(session, "inventory.manage") && (
          <Button variant="secondary" onClick={() => setManaging(true)}>
            Reasons
          </Button>
        )}
        {records && (
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-4" />
            Record wastage
          </Button>
        )}
      </div>
      <Loaded state={entries} what="The wastage entries">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty title={filtered ? "No wastage found" : `No wastage recorded at ${outletName}`} text={filtered ? "Try another period or reason." : "When something is spoiled, spilled or thrown away, record it here so the stock stays right."} />
          ) : (
            <>
              <Table
                label="Wastage"
                head={
                  <>
                    <th scope="col" className={th}>
                      Item
                    </th>
                    <th scope="col" className={thRight}>
                      Quantity
                    </th>
                    <th scope="col" className={th}>
                      Reason
                    </th>
                    {costs && (
                      <th scope="col" className={thRight}>
                        Cost
                      </th>
                    )}
                    <th scope="col" className={th}>
                      Recorded
                    </th>
                    <th scope="col" className={th}>
                      <span className="sr-only">Actions</span>
                    </th>
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={row.id} className={row.status === "reversed" ? "text-muted" : undefined}>
                    <td className={td}>
                      <span className={cn("block font-medium", row.status === "reversed" ? "line-through" : "text-ink")}>{row.itemName}</span>
                      <span className="block text-xs text-muted">
                        Wastage {row.number}
                        {row.batchNumber ? ` · batch ${row.batchNumber}` : ""}
                      </span>
                    </td>
                    <td className={tdRight}>
                      <span className={row.status === "reversed" ? "line-through" : "font-medium text-ink"}>{baseText(Math.abs(row.quantity), row.baseUnit)}</span>
                      {row.enteredUnit !== row.baseUnit && <span className="block text-xs text-muted">{enteredText(row.enteredQuantity, row.enteredUnit)}</span>}
                    </td>
                    <td className={td}>
                      <span className="block text-ink">{row.reason}</span>
                      {row.note && <span className="block max-w-xs text-xs text-muted">{row.note}</span>}
                      {row.status === "reversed" && (
                        <span className="mt-1 block max-w-xs text-xs">
                          <Badge tone="danger">Taken back</Badge> {row.reversedBy}: {row.reverseReason}
                        </span>
                      )}
                    </td>
                    {costs && <td className={tdRight}>{row.valuePaise === null ? "—" : formatInr(row.valuePaise)}</td>}
                    <td className={cn(td, "whitespace-nowrap text-xs text-muted")}>
                      {whenText(row.createdAt)}
                      <span className="block">{row.createdBy}</span>
                    </td>
                    <td className={tdRight}>
                      {row.status === "posted" && can(session, "inventory.adjust") && (
                        <Button variant="ghost" size="sm" onClick={() => setReversing(row)}>
                          Take back
                        </Button>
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
        <WastageForm
          outletId={outletId}
          reasons={reasons.data ?? []}
          onClose={() => setAdding(false)}
          onSaved={(entry) => {
            setAdding(false);
            setNotice(`Wastage ${entry.number} recorded: ${baseText(Math.abs(entry.quantity), entry.baseUnit)} of ${entry.itemName}. ${baseText(entry.quantityAfter, entry.baseUnit)} is left.`);
            setPage(1);
            entries.reload();
          }}
        />
      )}
      {managing && <ReasonsDialog reasons={reasons.data ?? []} onChanged={reasons.set} onClose={() => setManaging(false)} />}
      {reversing && (
        <ReverseDialog
          entry={reversing}
          onClose={() => setReversing(undefined)}
          onDone={(entry) => {
            setReversing(undefined);
            setNotice(`Wastage ${entry.number} taken back. The stock of ${entry.itemName} is restored.`);
            entries.reload();
          }}
        />
      )}
    </>
  );
}

export function WastagePage() {
  return (
    <InventoryPage tab="wastage" title="Wastage" description={(outlet) => (outlet ? `Stock ${outlet.name} lost: spoiled, spilled, damaged or expired.` : "Stock that was spoiled, spilled, damaged or expired.")}>
      {(outlet) => <Wastage outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}

// --- Adjustments -----------------------------------------------------------------

const ADJUST_REASONS = ["Entry mistake", "Found stock", "Missing stock", "Wrong unit entered", "Other"];

function AdjustmentForm({ outletId, onSaved, onClose }: { outletId: string; onSaved: (entry: StockEntry) => void; onClose: () => void }) {
  const [item, setItem] = useState<Item>();
  const [inStock, setInStock] = useState<number>();
  const [direction, setDirection] = useState<"add" | "remove">("remove");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!item) return;
    const controller = new AbortController();
    getStock(outletId, item.id, controller.signal)
      .then((stock) => setInStock(stock.quantity))
      .catch(() => undefined);
    return () => controller.abort();
  }, [item, outletId]);

  const amount = parseQuantity(quantity);
  const factor = item?.units.find((option) => option.value === unit)?.factor ?? 1;
  const after = item && inStock !== undefined && amount !== undefined ? Math.round((inStock + (direction === "add" ? 1 : -1) * amount * factor) * 1000) / 1000 : undefined;

  const clear = (key: string) => setFields((old) => (key in old ? Object.fromEntries(Object.entries(old).filter(([name]) => name !== key)) : old));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (!item) problems.itemId = "Choose an item.";
    if (amount === undefined || amount <= 0) problems.quantity = quantity.trim() === "" ? "Enter a quantity." : "Enter a number above 0, with at most 3 decimals.";
    if (!reason) problems.reason = "Choose a reason.";
    if (note.trim() === "") problems.note = "Say what happened, so the correction can be understood later.";
    setFields(problems);
    setMessage(undefined);
    if (!item || amount === undefined || Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      onSaved(await createAdjustment(outletId, { itemId: item.id, direction, quantity: amount, unit, reason, note: note.trim() }));
    } catch (caught) {
      const read = readFormError(caught);
      setFields({ ...read.fields, quantity: read.fields.quantity ?? read.fields.unit });
      setMessage(read.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title="Correct the stock"
      description="For when the system quantity is wrong. The change is recorded with your name, the reason and the quantity before and after."
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" type="submit" form="adjustment-form" loading={busy}>
            Save the correction
          </Button>
        </>
      }
    >
      <form id="adjustment-form" onSubmit={(event) => void save(event)} noValidate className="space-y-4 pb-1">
        {message && <FormAlert message={message} />}
        <ItemPicker
          label="Item"
          value={item}
          error={fields.itemId}
          autoFocus
          onPick={(picked) => {
            setItem(picked);
            clear("itemId");
            setInStock(undefined);
            setUnit(picked ? defaultUnit(picked) : "");
          }}
        />
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-ink">What is wrong?</legend>
          <div className="grid grid-cols-2 gap-2">
            {(["remove", "add"] as const).map((option) => (
              <label key={option} className="flex cursor-pointer items-center gap-2.5 rounded-control border border-line p-3 text-sm font-medium text-ink has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand">
                <input type="radio" name="direction" checked={direction === option} onChange={() => setDirection(option)} className="size-4 accent-brand" />
                {option === "remove" ? "The system shows too much" : "The system shows too little"}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <QuantityField label={direction === "add" ? "Quantity to add" : "Quantity to remove"} value={quantity} onChange={(value) => (setQuantity(value), clear("quantity"))} unit={unit} units={item?.units ?? []} onUnit={setUnit} error={fields.quantity} disabled={!item} />
          <div>
            <p className="mb-1.5 text-sm font-medium text-ink">Stock before and after</p>
            <p className="flex h-11 items-center gap-2 rounded-control bg-canvas px-3 text-[15px] tabular-nums text-ink" aria-live="polite">
              {item && inStock !== undefined ? (
                <>
                  <span>{baseText(inStock, item.baseUnit)}</span>
                  <span aria-hidden className="text-muted">
                    →
                  </span>
                  <span className={cn("font-semibold", after !== undefined && after < 0 && "text-danger")}>{after === undefined ? "—" : baseText(after, item.baseUnit)}</span>
                </>
              ) : (
                <span className="text-muted">{item ? "Loading" : "Choose an item first"}</span>
              )}
            </p>
          </div>
        </div>
        <SelectField label="Reason" value={reason} onChange={(event) => (setReason(event.target.value), clear("reason"))} error={fields.reason}>
          <option value="">Choose a reason</option>
          {ADJUST_REASONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </SelectField>
        <TextField label="Note" value={note} onChange={(event) => (setNote(event.target.value), clear("note"))} error={fields.note} maxLength={200} placeholder="What happened?" />
      </form>
    </Dialog>
  );
}

function Adjustments({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const adjusts = can(session, "inventory.adjust");
  const [period, setPeriod] = useState<Period>({ from: "", to: "" });
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string>();
  const bad = periodProblem(period);
  const entries = useLoad(`adjustments:${outletId}:${bad ? "" : `${period.from}:${period.to}`}:${page}`, (signal) => listEntries(outletId, "adjustment", { page, pageSize: 20, from: period.from || undefined, to: period.to || undefined }, signal));
  const filtered = period.from !== "" || period.to !== "";

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      <Panel className="mb-4 flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
        <PeriodFilter
          value={period}
          onChange={(next) => {
            setPeriod(next);
            setPage(1);
          }}
        />
        {adjusts && (
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-4" />
            Correct the stock
          </Button>
        )}
      </Panel>
      <Loaded state={entries} what="The adjustments">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty title={filtered ? "No adjustments found" : `No adjustments at ${outletName}`} text={filtered ? "Try another period." : adjusts ? "An adjustment corrects a quantity that is wrong in the system. Each one is recorded with who made it and why." : "Adjustments are made by managers. Each one is recorded with who made it and why."} />
          ) : (
            <>
              <Table
                label="Stock adjustments"
                head={
                  <>
                    <th scope="col" className={th}>
                      Item
                    </th>
                    <th scope="col" className={thRight}>
                      Change
                    </th>
                    <th scope="col" className={thRight}>
                      Before → after
                    </th>
                    <th scope="col" className={th}>
                      Reason
                    </th>
                    <th scope="col" className={th}>
                      Made
                    </th>
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className={td}>
                      <span className="block font-medium text-ink">{row.itemName}</span>
                      <span className="block text-xs text-muted">Adjustment {row.number}</span>
                    </td>
                    <td className={tdRight}>
                      <span className={cn("font-medium", row.quantity > 0 ? "text-success" : "text-danger")}>
                        {row.quantity > 0 ? "+" : "−"}
                        {baseText(Math.abs(row.quantity), row.baseUnit)}
                      </span>
                    </td>
                    <td className={cn(tdRight, "text-ink")}>
                      {baseText(row.quantityBefore, row.baseUnit)} → {baseText(row.quantityAfter, row.baseUnit)}
                    </td>
                    <td className={td}>
                      <span className="block text-ink">{row.reason}</span>
                      {row.note && <span className="block max-w-xs text-xs text-muted">{row.note}</span>}
                    </td>
                    <td className={cn(td, "whitespace-nowrap text-xs text-muted")}>
                      {whenText(row.createdAt)}
                      <span className="block">{row.createdBy}</span>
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
        <AdjustmentForm
          outletId={outletId}
          onClose={() => setAdding(false)}
          onSaved={(entry) => {
            setAdding(false);
            setNotice(`Adjustment ${entry.number} saved. ${entry.itemName} went from ${baseText(entry.quantityBefore, entry.baseUnit)} to ${baseText(entry.quantityAfter, entry.baseUnit)}.`);
            setPage(1);
            entries.reload();
          }}
        />
      )}
    </>
  );
}

export function AdjustmentsPage() {
  return (
    <InventoryPage tab="adjustments" title="Stock adjustments" description="Corrections made by hand when the system quantity was wrong. They cannot be edited or deleted; a wrong one is corrected by a new one.">
      {(outlet) => <Adjustments outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}
