"use client";

import { PackageX, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { can } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { type Alerts, baseText, getAlerts } from "@/lib/inventory";
import { type LiveEvent, useOutletEvents } from "@/lib/live";
import { useSession } from "./session-provider";

/** How long the "low stock" message stays on screen by itself. */
const TOAST_MS = 8000;

/**
 * Tells the people who look after the stock when something needs them: an
 * item at or below its minimum, a batch that has expired or will soon. The
 * count is always current; a message appears the moment an item runs low.
 */
function StockBell({ outletId }: { outletId: string }) {
  const [alerts, setAlerts] = useState<Alerts>();
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);

  const load = useCallback(
    (announce?: string) => {
      getAlerts(outletId)
        .then((loaded) => {
          setAlerts(loaded);
          const item = announce ? loaded.lowStock.find((entry) => entry.itemId === announce) : undefined;
          if (item) setToast(`${item.name} is low: ${baseText(item.quantity, item.baseUnit)} left, minimum ${baseText(item.minLevel, item.baseUnit)}.`);
        })
        .catch(() => undefined);
    },
    [outletId],
  );

  useOutletEvents(
    outletId,
    useCallback(
      (event: LiveEvent) => {
        if (event.topic === "hello") load();
        if (event.topic === "inventory") load(event.action === "low_stock" && typeof event.itemId === "string" ? event.itemId : undefined);
      },
      [load],
    ),
  );

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const low = alerts?.lowStock ?? [];
  const count = low.length + (alerts?.expired ?? 0) + (alerts?.expiringSoon ?? 0);
  const urgent = low.length > 0 || (alerts?.expired ?? 0) > 0;

  return (
    <div ref={panel} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-label={count === 0 ? "Stock alerts: nothing needs attention" : `Stock alerts: ${count} need attention`}
        onClick={() => {
          setOpen((value) => !value);
          if (!open) load();
        }}
        className={cn("relative flex size-10 items-center justify-center rounded-control focus-visible:outline-2 focus-visible:outline-brand", count > 0 ? "bg-warning-soft text-warning hover:opacity-90" : "text-muted hover:bg-canvas hover:text-ink")}
      >
        <PackageX aria-hidden className="size-5" />
        {count > 0 && <span className={cn("absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-bold text-white", urgent ? "bg-danger" : "bg-warning")}>{count}</span>}
      </button>

      {open && (
        <div role="dialog" aria-label="Stock alerts" className="fixed inset-x-2 top-16 z-40 flex max-h-[70vh] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-2xl shadow-ink/20 sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-96">
          <p className="border-b border-line px-4 py-3 text-[15px] font-semibold text-ink">Stock alerts</p>
          {count === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted">Nothing needs attention. You are told here when an item reaches its minimum level or a batch is about to expire.</p>
          ) : (
            <div className="overflow-y-auto">
              {((alerts?.expired ?? 0) > 0 || (alerts?.expiringSoon ?? 0) > 0) && (
                <Link href="/inventory/expiry" onClick={() => setOpen(false)} className="block border-b border-line px-4 py-3 hover:bg-canvas/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand">
                  {(alerts?.expired ?? 0) > 0 && (
                    <span className="block text-sm font-medium text-danger">
                      {alerts?.expired} batch{alerts?.expired === 1 ? " has" : "es have"} expired
                    </span>
                  )}
                  {(alerts?.expiringSoon ?? 0) > 0 && (
                    <span className="block text-sm font-medium text-warning">
                      {alerts?.expiringSoon} batch{alerts?.expiringSoon === 1 ? "" : "es"} expire{alerts?.expiringSoon === 1 ? "s" : ""} within {alerts?.warningDays} days
                    </span>
                  )}
                  <span className="block text-xs text-muted">Open the expiry list</span>
                </Link>
              )}
              {low.length > 0 && (
                <>
                  <p className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-muted">Low stock</p>
                  <ul className="divide-y divide-line">
                    {low.slice(0, 8).map((item) => (
                      <li key={item.itemId} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-ink">{item.name}</span>
                          <span className="block text-xs text-muted">
                            Minimum {baseText(item.minLevel, item.baseUnit)}
                            {item.reorderQuantity !== null ? ` · reorder ${baseText(item.reorderQuantity, item.baseUnit)}` : ""}
                          </span>
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums text-danger">{baseText(item.quantity, item.baseUnit)}</span>
                      </li>
                    ))}
                  </ul>
                  <Link href="/inventory" onClick={() => setOpen(false)} className="block border-t border-line px-4 py-3 text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
                    {low.length > 8 ? `See all ${low.length} in the stock list` : "Open the stock list"}
                  </Link>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <div aria-live="polite" className="pointer-events-none fixed inset-x-2 top-16 z-50 flex justify-center sm:inset-x-auto sm:right-4 sm:justify-end">
        {toast && (
          <div role="status" className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-card border border-warning/50 bg-surface p-3.5 shadow-xl shadow-ink/15">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-warning text-white">
              <PackageX aria-hidden className="size-5" />
            </span>
            <p className="min-w-0 flex-1 text-sm font-medium text-ink">{toast}</p>
            <button type="button" aria-label="Dismiss" onClick={() => setToast(undefined)} className="flex size-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
              <X aria-hidden className="size-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Shown to people who may see the stock, while they work at an outlet. */
export function StockAlerts() {
  const { session, outlet } = useSession();
  if (!outlet || !can(session, "inventory.view")) return null;
  return <StockBell key={outlet.id} outletId={outlet.id} />;
}
