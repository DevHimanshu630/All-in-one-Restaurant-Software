"use client";

import { BellOff, BellRing, ChefHat, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { type KitchenTicket, listReady, liveQuantity, servedWord, ticketAction, ticketPlace } from "@/lib/kitchen";
import { beep, type LiveEvent, readFlag, useOutletEvents, writeFlag } from "@/lib/live";
import { elapsed } from "@/lib/orders";
import { useSession } from "./session-provider";

const SOUND_KEY = "rms:ready-sound";
/** How long the "food is ready" message stays on screen by itself. */
const TOAST_MS = 10_000;

interface Toast {
  id: string;
  /** The order it is about: a later message for the same order replaces it. */
  order: string;
  title: string;
  items: string;
  mine: boolean;
}

/**
 * Tells waiters and cashiers the moment food is ready, on whatever screen
 * they are: a message, an optional sound, and a list of everything waiting
 * to be served. Food leaves the list when it is marked served.
 */
function Alerts({ outletId }: { outletId: string }) {
  const { session } = useSession();
  const mayServe = can(session, "orders.manage");
  const [waiting, setWaiting] = useState<KitchenTicket[]>([]);
  const [open, setOpen] = useState(false);
  const [sound, setSound] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState<string>();
  const [, setTick] = useState(0);
  const soundOn = useRef(false);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      const stored = readFlag(SOUND_KEY, true);
      setSound(stored);
      soundOn.current = stored;
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const load = useCallback(() => {
    listReady(outletId)
      .then((tickets) => {
        setWaiting(tickets);
        setTick((n) => n + 1);
      })
      .catch(() => undefined);
  }, [outletId]);

  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);
  useOutletEvents(
    outletId,
    useCallback(
      (event: LiveEvent) => {
        if (!["hello", "kot", "order"].includes(event.topic)) return;
        if (event.topic === "kot" && event.action === "ready") {
          const table = typeof event.tableName === "string" && event.tableName ? (/^\d+$/.test(event.tableName) ? `Table ${event.tableName}` : event.tableName) : event.orderType === "takeaway" ? "Takeaway" : event.orderType === "delivery" ? "Delivery" : "Dine-in";
          const names = Array.isArray(event.items) ? (event.items as string[]) : [];
          const toast: Toast = {
            id: `${String(event.orderId)}-${Date.now()}`,
            order: String(event.orderId),
            title: `${table} · Order #${String(event.orderNumber)}`,
            items: names.join(", "),
            mine: event.waiterId === session.user.id || (!event.waiterId && event.createdBy === session.user.id),
          };
          // Dishes of one order that come up one after another are one message, not a pile of them.
          setToasts((current) => {
            const earlier = current.find((t) => t.order === toast.order);
            const merged = earlier ? { ...toast, items: [...new Set([...earlier.items.split(", "), ...names])].filter(Boolean).join(", ") } : toast;
            return [...current.filter((t) => t.order !== toast.order).slice(-2), merged];
          });
          setTimeout(() => setToasts((current) => current.filter((t) => t.id !== toast.id)), TOAST_MS);
          if (soundOn.current) beep("ready");
        }
        clearTimeout(pending.current);
        pending.current = setTimeout(load, 200);
      },
      [load, session.user.id],
    ),
  );

  // Close the list on a click outside it or on Escape.
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => panel.current && !panel.current.contains(event.target as Node) && setOpen(false);
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const serve = async (ticket: KitchenTicket) => {
    setBusy(ticket.id);
    await ticketAction(ticket.id, "serve").catch(() => undefined);
    load();
    setBusy(undefined);
  };
  const count = waiting.length;

  return (
    <div ref={panel} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-label={count === 0 ? "Food ready: nothing waiting" : `Food ready: ${count} waiting to be served`}
        onClick={() => setOpen((v) => !v)}
        className={cn("relative flex size-10 items-center justify-center rounded-control focus-visible:outline-2 focus-visible:outline-brand", count > 0 ? "bg-success-soft text-success hover:opacity-90" : "text-muted hover:bg-canvas hover:text-ink")}
      >
        <ChefHat aria-hidden className="size-5" />
        {count > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-success px-1 text-xs font-bold text-white">{count}</span>}
      </button>

      {open && (
        <div role="dialog" aria-label="Food ready to serve" className="fixed inset-x-2 top-16 z-40 flex max-h-[70vh] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-2xl shadow-ink/20 sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-96">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <p className="text-[15px] font-semibold text-ink">Ready to serve</p>
            <button
              type="button"
              aria-pressed={sound}
              onClick={() => {
                const next = !sound;
                setSound(next);
                soundOn.current = next;
                writeFlag(SOUND_KEY, next);
                if (next) beep("ready");
              }}
              className="flex h-9 items-center gap-1.5 rounded-control border border-line px-2.5 text-xs font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
            >
              {sound ? <BellRing aria-hidden className="size-4 text-brand" /> : <BellOff aria-hidden className="size-4 text-muted" />}
              Sound {sound ? "on" : "off"}
            </button>
          </div>
          {count === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted">Nothing is waiting. You are told here the moment the kitchen marks food ready.</p>
          ) : (
            <ul className="divide-y divide-line overflow-y-auto">
              {waiting.map((ticket) => {
                const ready = ticket.items.filter((item) => item.status === "ready");
                const mine = ticket.order.waiterId === session.user.id;
                return (
                  <li key={ticket.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <Link href={`/orders/order?id=${ticket.order.id}`} onClick={() => setOpen(false)} className="min-w-0 rounded focus-visible:outline-2 focus-visible:outline-brand">
                        <span className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                          {ticketPlace(ticket)}
                          {mine && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand-strong">Yours</span>}
                        </span>
                        <span className="block text-xs text-muted">
                          Order #{ticket.order.number} · ready {ticket.items.some((i) => i.readyAt) ? elapsed(ready.map((i) => i.readyAt ?? "").sort()[0] || ticket.createdAt) : ""}
                          {ticket.order.waiterName && !mine ? ` · ${ticket.order.waiterName}` : ""}
                        </span>
                      </Link>
                      {mayServe && (
                        <Button size="sm" loading={busy === ticket.id} onClick={() => void serve(ticket)} className="bg-success hover:bg-success hover:opacity-90">
                          {servedWord(ticket.order.orderType)}
                        </Button>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-ink">{ready.map((item) => `${liveQuantity(item)} × ${item.name}`).join(", ")}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* Under the top bar, clear of the buttons at the bottom of the order and billing screens. */}
      <div aria-live="assertive" className="pointer-events-none fixed inset-x-2 top-16 z-50 flex flex-col items-center gap-2 sm:inset-x-auto sm:right-4 sm:items-end">
        {toasts.map((toast) => (
          <div key={toast.id} role="status" className={cn("pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-card border bg-surface p-3.5 shadow-xl shadow-ink/15", toast.mine ? "border-success ring-2 ring-success/30" : "border-success/40")}>
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success text-white">
              <ChefHat aria-hidden className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold text-ink">
                Ready: {toast.title}
                {toast.mine ? " · yours" : ""}
              </p>
              {toast.items && <p className="truncate text-sm text-muted">{toast.items}</p>}
            </div>
            <button type="button" aria-label="Dismiss" onClick={() => setToasts((current) => current.filter((t) => t.id !== toast.id))} className="flex size-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
              <X aria-hidden className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Shown to people who serve food or take payments, while they work at an outlet. */
export function ReadyAlerts() {
  const { session, outlet } = useSession();
  if (!outlet || !(can(session, "orders.manage") || can(session, "billing.use"))) return null;
  return <Alerts key={outlet.id} outletId={outlet.id} />;
}
