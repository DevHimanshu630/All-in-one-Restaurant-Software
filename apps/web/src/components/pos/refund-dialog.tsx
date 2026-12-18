"use client";

import { Minus, Plus } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { readFormError } from "@/lib/auth";
import { type Bill, lineChoices, lineShare, METHOD_LABELS, type PaymentMethod, type RefundInput } from "@/lib/bills";
import { cn } from "@/lib/cn";
import { formatInr, parseRupees, rupeesInput } from "@/lib/money";

const REASONS = ["Guest complaint", "Wrong item served", "Item not available", "Billing mistake"];
const WAYS: PaymentMethod[] = ["cash", "upi", "card"];

/** Gives money back on a paid bill, by an amount or by choosing the items it is for. */
export function RefundDialog({ bill, onClose, refund }: { bill: Bill; onClose: () => void; refund: (input: RefundInput) => Promise<Bill> }) {
  const ways = WAYS.filter((way) => bill.refundable[way] > 0);
  const [method, setMethod] = useState<PaymentMethod>(ways[0] ?? "cash");
  const [mode, setMode] = useState<"amount" | "items">("amount");
  const [amount, setAmount] = useState("");
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [reason, setReason] = useState("");
  const [fields, setFields] = useState<{ amount?: string; reason?: string }>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const key = useRef<string | undefined>(undefined);

  const room = bill.refundable[method];
  const lines = bill.lines.filter((line) => line.status === "active");
  const itemsTotal = lines.reduce((sum, line) => sum + lineShare(line, picked[line.id] ?? 0), 0);
  const value = mode === "items" ? itemsTotal : amount.trim() === "" ? room : parseRupees(amount);
  const step = (lineId: string, by: number, most: number) => {
    setPicked((now) => ({ ...now, [lineId]: Math.max(0, Math.min(most, (now[lineId] ?? 0) + by)) }));
    setFields((now) => ({ ...now, amount: undefined }));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: typeof fields = {};
    if (value === undefined || value < 1) problems.amount = mode === "items" ? "Choose the items to refund." : "Enter the amount to refund.";
    else if (value > room) problems.amount = `At most ${formatInr(room)} can be refunded by ${METHOD_LABELS[method] === "UPI" ? "UPI" : METHOD_LABELS[method].toLowerCase()}.`;
    if (reason.trim().length < 3) problems.reason = "Enter a reason.";
    setFields(problems);
    setFormError(undefined);
    if (Object.keys(problems).length > 0 || value === undefined) return;
    key.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      await refund({
        idempotencyKey: key.current,
        method,
        reason: reason.trim(),
        ...(mode === "items"
          ? {
              items: Object.entries(picked)
                .filter(([, quantity]) => quantity > 0)
                .map(([lineId, quantity]) => ({ lineId, quantity })),
            }
          : { amountPaise: value }),
      });
      onClose();
    } catch (error) {
      if (error instanceof ApiError) {
        key.current = undefined;
        const read = readFormError(error);
        setFields({ amount: read.fields.amountPaise ?? read.fields.items, reason: read.fields.reason });
        setFormError(read.message ?? read.fields.method);
      } else {
        setFormError("The refund may not have been recorded. Check your connection and press the button again: it will not be given twice.");
      }
    } finally {
      setBusy(false);
    }
  }

  const segment = (on: boolean) => cn("h-9 rounded-[0.4rem] px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand", on ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink");
  return (
    <Dialog open onClose={onClose} title="Refund" description={`Bill no. ${bill.invoiceNumber}. The bill itself does not change; the refund is recorded next to it.`}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <FormAlert message={formError} />}
        <div>
          <p className="mb-1.5 text-sm font-medium text-ink">Give it back by</p>
          <div role="radiogroup" aria-label="Refund method" className="grid gap-2" style={{ gridTemplateColumns: `repeat(${ways.length}, minmax(0, 1fr))` }}>
            {ways.map((way) => (
              <button
                key={way}
                type="button"
                role="radio"
                aria-checked={method === way}
                onClick={() => {
                  setMethod(way);
                  setFields({});
                }}
                className={cn("rounded-control border px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", method === way ? "border-brand bg-brand-soft" : "border-line bg-surface hover:bg-canvas")}
              >
                <span className="block text-sm font-medium text-ink">{METHOD_LABELS[way]}</span>
                <span className="block text-xs tabular-nums text-muted">up to {formatInr(bill.refundable[way])}</span>
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted">{method === "cash" ? "The cash comes out of the cash drawer." : `Recorded here only. Return the money to the guest from your ${method === "card" ? "card machine" : "UPI app"}.`}</p>
        </div>

        <div role="radiogroup" aria-label="Refund by" className="grid grid-cols-2 gap-1 rounded-control bg-canvas p-1">
          <button type="button" role="radio" aria-checked={mode === "amount"} onClick={() => (setMode("amount"), setFields({}))} className={segment(mode === "amount")}>
            An amount
          </button>
          <button type="button" role="radio" aria-checked={mode === "items"} onClick={() => (setMode("items"), setFields({}))} className={segment(mode === "items")}>
            Chosen items
          </button>
        </div>

        {mode === "amount" ? (
          <TextField
            label="Amount to refund"
            prefix="₹"
            inputMode="decimal"
            autoComplete="off"
            placeholder={rupeesInput(room)}
            value={amount}
            onChange={(e) => (setAmount(e.target.value), setFields((now) => ({ ...now, amount: undefined })))}
            error={fields.amount}
            hint={`Leave empty to refund all ${formatInr(room)} paid by ${METHOD_LABELS[method] === "UPI" ? "UPI" : METHOD_LABELS[method].toLowerCase()}.`}
          />
        ) : (
          <div>
            <ul aria-label="Items to refund" className="max-h-52 divide-y divide-line overflow-y-auto rounded-control border border-line">
              {lines.map((line) => {
                const count = picked[line.id] ?? 0;
                return (
                  <li key={line.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-ink">{line.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {[lineChoices(line), `${line.quantity} on the bill`].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center rounded-control border border-line">
                      <button type="button" aria-label={`${line.name}: one less`} disabled={count === 0} onClick={() => step(line.id, -1, line.quantity)} className="flex size-9 items-center justify-center text-ink hover:bg-canvas disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-brand">
                        <Minus aria-hidden className="size-4" />
                      </button>
                      <span aria-label={`${line.name}: ${count} to refund`} className="w-7 text-center text-sm font-semibold tabular-nums text-ink">
                        {count}
                      </span>
                      <button type="button" aria-label={`${line.name}: one more`} disabled={count >= line.quantity} onClick={() => step(line.id, 1, line.quantity)} className="flex size-9 items-center justify-center text-ink hover:bg-canvas disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-brand">
                        <Plus aria-hidden className="size-4" />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
            <p role="status" className={cn("mt-1.5 text-sm", fields.amount ? "text-danger" : "text-muted")}>
              {fields.amount ?? (itemsTotal > 0 ? `Comes to ${formatInr(itemsTotal)}, GST included.` : "Choose how many of each item to refund.")}
            </p>
          </div>
        )}

        <div className="space-y-2">
          <TextField label="Reason" maxLength={200} autoComplete="off" value={reason} onChange={(e) => (setReason(e.target.value), setFields((now) => ({ ...now, reason: undefined })))} error={fields.reason} />
          <div className="flex flex-wrap gap-2" aria-label="Common reasons">
            {REASONS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={reason === option}
                onClick={() => (setReason(option), setFields((now) => ({ ...now, reason: undefined })))}
                className={cn("h-9 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", reason === option ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} className="bg-danger hover:bg-danger/90">
            {value !== undefined && value > 0 && value <= room ? `Refund ${formatInr(value)}` : "Refund"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
