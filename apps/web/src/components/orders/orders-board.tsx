"use client";

import { Flame, History, Plus } from "lucide-react";
import Link from "next/link";
import { DeliveryAttention } from "./delivery-panel";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import type { Channel } from "@/lib/menu";
import { formatInr } from "@/lib/money";
import { elapsed, getOrderSetup, listLiveOrders, type OrderSetup, type OrderSummary, orderNumber, orderPlace, STATUS_TONES, statusLabel } from "@/lib/orders";
import { type LiveEvent, useOutletEvents } from "@/lib/live";
import { CHANNEL_LABELS } from "@/lib/outlet-menu";
import { NewOrderDialog } from "./new-order";

/** Changes arrive live. The list still asks now and then, in case an update was lost on a poor network. */
const REFRESH_MS = 30_000;

function Board({ outletId, outletName }: { outletId: string; outletName: string }) {
  const [orders, setOrders] = useState<OrderSummary[]>();
  const [setup, setSetup] = useState<OrderSetup>();
  const [failed, setFailed] = useState(false);
  const [type, setType] = useState<Channel | "all">("all");
  const [creating, setCreating] = useState(false);
  const [, setTick] = useState(0);
  const reload = useRef<() => void>(undefined);
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);
  useOutletEvents(
    outletId,
    useCallback((event: LiveEvent) => {
      if (!["hello", "order", "kot", "bill", "payment", "refund"].includes(event.topic)) return;
      // Several updates often come together: load once for all of them.
      clearTimeout(pending.current);
      pending.current = setTimeout(() => reload.current?.(), 150);
    }, []),
  );

  useEffect(() => {
    const controller = new AbortController();
    getOrderSetup(outletId, controller.signal)
      .then(setSetup)
      .catch(() => undefined);
    const load = () =>
      listLiveOrders(outletId, controller.signal)
        .then((loaded) => {
          setOrders(loaded);
          setFailed(false);
          setTick((n) => n + 1);
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailed(true);
        });
    reload.current = () => void load();
    void load();
    // Only while the screen is being looked at.
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), REFRESH_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [outletId]);

  const shown = (orders ?? []).filter((order) => type === "all" || order.orderType === type);
  const count = (kind: Channel) => (orders ?? []).filter((order) => order.orderType === kind).length;
  const chip = (on: boolean) => cn("h-10 shrink-0 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", on ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink hover:bg-canvas");

  return (
    <>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <PageHeader title="Orders" description={`Orders being served at ${outletName}. The list updates by itself.`} />
        <div className="flex gap-2">
          <Link href="/orders/history" className="flex h-11 items-center gap-1.5 rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
            <History aria-hidden className="size-4 text-muted" />
            Past orders
          </Link>
          <Button size="lg" disabled={!setup} onClick={() => setCreating(true)}>
            <Plus aria-hidden className="size-4" />
            New order
          </Button>
        </div>
      </div>

      <DeliveryAttention outletId={outletId} />

      {setup && setup.orderTypes.length > 1 && (
        <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:px-0" role="group" aria-label="Kind of order">
          <button type="button" aria-pressed={type === "all"} onClick={() => setType("all")} className={chip(type === "all")}>
            All · {(orders ?? []).length}
          </button>
          {setup.orderTypes.map((kind) => (
            <button key={kind} type="button" aria-pressed={type === kind} onClick={() => setType(kind)} className={chip(type === kind)}>
              {CHANNEL_LABELS[kind]} · {count(kind)}
            </button>
          ))}
        </div>
      )}

      {failed && !orders ? (
        <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">The orders could not be loaded</p>
          <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
        </div>
      ) : !orders ? (
        <Spinner label="Loading" />
      ) : shown.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <p className="font-medium text-ink">{orders.length === 0 ? "No orders are being served" : `No ${CHANNEL_LABELS[type as Channel].toLowerCase()} orders right now`}</p>
          <p className="mt-1 text-sm text-muted">Press New order to take one.</p>
        </div>
      ) : (
        <ul aria-label="Orders being served" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((order) => (
            <li key={order.id}>
              <Link
                href={`/orders/order?id=${order.id}`}
                aria-label={`Order ${orderNumber(order)}, ${orderPlace(order)}, ${statusLabel(order)}`}
                className={cn("flex h-full flex-col gap-3 rounded-card border bg-surface p-4 hover:border-brand/60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", order.priority === "urgent" ? "border-danger/50 ring-1 ring-danger/20" : "border-line")}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-lg font-semibold text-ink">
                      {orderNumber(order)}
                      {order.priority === "urgent" && (
                        <span className="flex items-center gap-1 rounded-full bg-danger-soft px-2 py-0.5 text-xs font-medium text-danger">
                          <Flame aria-hidden className="size-3" />
                          Urgent
                        </span>
                      )}
                    </p>
                    <p className="truncate text-[15px] text-ink">{orderPlace(order)}</p>
                  </div>
                  <Badge tone={STATUS_TONES[order.status]}>{statusLabel(order)}</Badge>
                </div>
                <p className="text-sm text-muted">
                  {order.source ? `${order.source.name} · ${order.source.ref}` : CHANNEL_LABELS[order.orderType]}
                  {order.guests ? ` · ${order.guests} guests` : ""} · {order.itemCount} {order.itemCount === 1 ? "item" : "items"} · {elapsed(order.createdAt)}
                </p>
                <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-3 text-sm">
                  <span className="flex flex-wrap gap-1.5">
                    {order.unsentCount > 0 && <Badge tone="danger">{order.unsentCount} not sent</Badge>}
                    {order.bill && order.bill.status !== "cancelled" && <Badge tone={order.bill.status === "paid" ? "success" : "warning"}>{order.bill.status === "paid" ? "Paid" : order.bill.status === "draft" ? "Bill made" : "Bill to pay"}</Badge>}
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-ink">{formatInr(order.totalPaise, { trim: true })}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating && setup && <NewOrderDialog outletId={outletId} setup={setup} onClose={() => setCreating(false)} />}
    </>
  );
}

function BoardForOutlet() {
  const { outlet } = useSession();
  return (
    <div className="mx-auto max-w-6xl">
      {outlet ? (
        <Board key={outlet.id} outletId={outlet.id} outletName={outlet.name} />
      ) : (
        <div className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">You are not assigned to an outlet</p>
          <p className="mt-1 text-sm text-muted">Ask your manager or the owner to assign you to one. Orders are taken at an outlet.</p>
        </div>
      )}
    </div>
  );
}

export function OrdersPage() {
  return (
    <RequirePermission permission="orders.manage">
      <BoardForOutlet />
    </RequirePermission>
  );
}
