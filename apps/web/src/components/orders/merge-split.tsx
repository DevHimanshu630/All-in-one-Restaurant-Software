"use client";

import { Minus, Plus } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { formatInr } from "@/lib/money";
import { itemChoices, listLiveOrders, type Order, type OrderSummary, orderNumber, orderPlace, STATUS_LABELS } from "@/lib/orders";

/** Folds other orders of the same kind into this one, for guests who pay together. */
export function MergeDialog({ order, onClose, merge }: { order: Order; onClose: () => void; merge: (sourceIds: string[]) => Promise<unknown> }) {
  const [others, setOthers] = useState<OrderSummary[]>();
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    listLiveOrders(order.outletId, controller.signal)
      .then((all) => setOthers(all.filter((o) => o.id !== order.id && o.orderType === order.orderType && (!o.bill || ["draft", "cancelled"].includes(o.bill.status)))))
      .catch(() => setOthers([]));
    return () => controller.abort();
  }, [order.id, order.outletId, order.orderType]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (picked.length === 0) return setError("Choose at least one order to merge.");
    setBusy(true);
    const failed = await merge(picked);
    setBusy(false);
    if (!failed) return onClose();
    const read = readFormError(failed);
    setError(read.message ?? Object.values(read.fields)[0]);
  }

  return (
    <Dialog open onClose={onClose} title={`Merge into order ${orderNumber(order)}`} description="The items of the orders you choose move to this order. Nothing is sent to the kitchen again. The other orders are kept, marked as merged.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {error && <FormAlert message={error} />}
        {!others ? (
          <p className="text-sm text-muted">Loading the orders…</p>
        ) : others.length === 0 ? (
          <p className="rounded-control bg-canvas px-3 py-3 text-sm text-muted">There is no other order of this kind that can be merged right now.</p>
        ) : (
          <ul aria-label="Orders to merge" className="max-h-64 divide-y divide-line overflow-y-auto rounded-control border border-line">
            {others.map((other) => {
              const on = picked.includes(other.id);
              return (
                <li key={other.id}>
                  <label className={cn("flex cursor-pointer items-center gap-3 px-3 py-2.5", on && "bg-brand-soft")}>
                    <input type="checkbox" checked={on} onChange={() => (setPicked((now) => (on ? now.filter((id) => id !== other.id) : [...now, other.id])), setError(undefined))} className="size-4 accent-brand" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium text-ink">
                        {orderNumber(other)} · {orderPlace(other)}
                      </span>
                      <span className="block text-xs text-muted">
                        {STATUS_LABELS[other.status]} · {other.itemCount} {other.itemCount === 1 ? "item" : "items"}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-medium tabular-nums text-ink">{formatInr(other.totalPaise, { trim: true })}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-sm text-muted">A bill that was made but not yet issued is dropped; make the bill again after merging, and give any discount again.</p>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!others || others.length === 0}>
            {picked.length > 1 ? `Merge ${picked.length} orders` : "Merge"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Moves chosen items to a new order, for guests who want separate bills. */
export function SplitDialog({ order, onClose, split }: { order: Order; onClose: () => void; split: (items: { itemId: string; quantity: number }[]) => Promise<unknown> }) {
  const items = order.items.filter((item) => item.status === "active");
  const [moving, setMoving] = useState<Record<string, number>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const moved = items.reduce((sum, item) => sum + (moving[item.id] ?? 0), 0);
  const total = items.reduce((sum, item) => sum + item.quantity, 0);
  const amount = items.reduce((sum, item) => sum + item.unitPricePaise * (moving[item.id] ?? 0), 0);
  const step = (id: string, by: number, most: number) => (setMoving((now) => ({ ...now, [id]: Math.max(0, Math.min(most, (now[id] ?? 0) + by)) })), setError(undefined));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (moved === 0) return setError("Choose the items to move to the new order.");
    if (moved === total) return setError("Leave at least one item on this order.");
    setBusy(true);
    const failed = await split(
      Object.entries(moving)
        .filter(([, quantity]) => quantity > 0)
        .map(([itemId, quantity]) => ({ itemId, quantity })),
    );
    setBusy(false);
    if (!failed) return;
    const read = readFormError(failed);
    setError(read.message ?? Object.values(read.fields)[0]);
  }

  return (
    <Dialog open onClose={onClose} title={`Split order ${orderNumber(order)}`} description="Choose what moves to a new order at the same table. Each order then gets its own bill. Nothing is sent to the kitchen again.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {error && <FormAlert message={error} />}
        <ul aria-label="Items to move" className="max-h-64 divide-y divide-line overflow-y-auto rounded-control border border-line">
          {items.map((item) => {
            const count = moving[item.id] ?? 0;
            return (
              <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink">{item.name}</span>
                  <span className="block truncate text-xs text-muted">{[itemChoices(item), `${item.quantity} on the order`].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="flex shrink-0 items-center rounded-control border border-line">
                  <button type="button" aria-label={`${item.name}: move one less`} disabled={count === 0} onClick={() => step(item.id, -1, item.quantity)} className="flex size-9 items-center justify-center text-ink hover:bg-canvas disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-brand">
                    <Minus aria-hidden className="size-4" />
                  </button>
                  <span aria-label={`${item.name}: ${count} to move`} className="w-7 text-center text-sm font-semibold tabular-nums text-ink">
                    {count}
                  </span>
                  <button type="button" aria-label={`${item.name}: move one more`} disabled={count >= item.quantity} onClick={() => step(item.id, 1, item.quantity)} className="flex size-9 items-center justify-center text-ink hover:bg-canvas disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-brand">
                    <Plus aria-hidden className="size-4" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
        <p role="status" className="text-sm text-muted">
          {moved === 0 ? "Nothing chosen yet." : `${moved} ${moved === 1 ? "item" : "items"} to the new order, ${formatInr(amount)} before charges and GST. ${total - moved} stay here.`}
        </p>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Move to a new order
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
