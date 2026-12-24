"use client";

import { Bike, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { useLoad } from "@/components/platform/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type DeliveryOrder, deliveryAmountRows, getDeliveryForOrder, listDeliveryAttention, markDeliverySeen } from "@/lib/delivery";
import { type LiveEvent, useOutletEvents } from "@/lib/live";
import { formatInr } from "@/lib/money";

/**
 * On an order that came from a delivery app: which app, the app's own order
 * number, what the customer paid there, and anything staff must look at.
 */
export function DeliveryDetails({ orderId, outletId }: { orderId: string; outletId: string }) {
  const [turn, setTurn] = useState(0);
  const { latest: sent } = useLoad((signal) => getDeliveryForOrder(orderId, signal), [orderId, turn]);
  const [busy, setBusy] = useState(false);
  useOutletEvents(
    outletId,
    useCallback((event: LiveEvent) => {
      if (event.topic === "order" && event.orderId === orderId) setTurn((n) => n + 1);
    }, [orderId]),
  );
  if (!sent) return null;

  async function seen() {
    if (!sent) return;
    setBusy(true);
    await markDeliverySeen(sent.id).catch(() => undefined);
    setBusy(false);
    setTurn((n) => n + 1);
  }

  return (
    <section aria-label={`From ${sent.platformName}`} className="space-y-3 rounded-card border border-line bg-canvas p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink">
          <Bike aria-hidden className="size-4 shrink-0 text-muted" />
          <span className="truncate">
            {sent.platformName} · {sent.platformOrderId}
          </span>
        </p>
        {sent.status === "cancelled" ? <Badge tone="danger">Cancelled on the app</Badge> : <Badge tone="success">Paid on the app · {formatInr(sent.amounts.totalPaise)}</Badge>}
      </div>

      {sent.needsAttention && sent.attentionNote && (
        <div role="alert" className="flex flex-col gap-2 rounded-control bg-warning-soft p-3 text-sm text-warning sm:flex-row sm:items-center sm:justify-between">
          <p className="flex min-w-0 items-start gap-2">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>{sent.attentionNote}</span>
          </p>
          <Button variant="secondary" size="sm" className="shrink-0" disabled={busy} onClick={() => void seen()}>
            I have seen this
          </Button>
        </div>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer select-none text-muted hover:text-ink">What the app sent</summary>
        <ul className="mt-2 divide-y divide-line">
          {sent.items.map((item, index) => (
            <li key={`${item.platformItemId}-${index}`} className="flex items-start justify-between gap-3 py-1.5">
              <span className="min-w-0 text-ink">
                {item.quantity} × {item.name}
                {!item.matched && (
                  <span className="ml-2 inline-block align-middle">
                    <Badge tone="warning">Not on your menu</Badge>
                  </span>
                )}
                {item.note ? <span className="block text-muted">{item.note}</span> : null}
              </span>
              <span className="shrink-0 tabular-nums text-ink">{formatInr(item.unitPricePaise * item.quantity)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-2 space-y-1 border-t border-line pt-2">
          {deliveryAmountRows(sent.amounts).map((row) => (
            <div key={row.label} className="flex justify-between gap-3 text-muted">
              <dt>{row.label}</dt>
              <dd className="tabular-nums">{formatInr(row.paise)}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 font-medium text-ink">
            <dt>Paid on the app</dt>
            <dd className="tabular-nums">{formatInr(sent.amounts.totalPaise)}</dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-muted">These are the app&apos;s prices, kept as they came. The app collects the money and the tax on it, so no bill is made here.</p>
      </details>
    </section>
  );
}

/** Above the list of orders: orders from delivery apps that someone must look at. */
export function DeliveryAttention({ outletId }: { outletId: string }) {
  const [turn, setTurn] = useState(0);
  const { latest } = useLoad((signal) => listDeliveryAttention(outletId, signal), [outletId, turn]);
  const [busy, setBusy] = useState<string>();
  useOutletEvents(
    outletId,
    useCallback((event: LiveEvent) => {
      if (event.topic === "order" || event.topic === "hello") setTurn((n) => n + 1);
    }, []),
  );
  const waiting: DeliveryOrder[] = latest ?? [];
  if (waiting.length === 0) return null;

  async function seen(id: string) {
    setBusy(id);
    await markDeliverySeen(id).catch(() => undefined);
    setBusy(undefined);
    setTurn((n) => n + 1);
  }

  return (
    <section aria-label="Delivery app orders that need a look" className="mb-4 space-y-2">
      {waiting.map((order) => (
        <div key={order.id} role="alert" className="flex flex-col gap-3 rounded-card border border-warning/30 bg-warning-soft p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p className="flex min-w-0 items-start gap-2 text-warning">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">
              <span className="font-medium">
                {order.platformName} order {order.platformOrderId}
                {order.orderNumber ? ` (#${order.orderNumber})` : ""}
              </span>
              <span className="block">{order.attentionNote}</span>
            </span>
          </p>
          <div className="flex shrink-0 gap-2">
            {order.orderId && (
              <Link href={`/orders/order?id=${order.orderId}`} className="flex h-9 items-center rounded-control border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
                Open the order
              </Link>
            )}
            <Button variant="secondary" size="sm" disabled={busy === order.id} onClick={() => void seen(order.id)}>
              Seen
            </Button>
          </div>
        </div>
      ))}
    </section>
  );
}
