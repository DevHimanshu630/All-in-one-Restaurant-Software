"use client";

import { Check, ChevronDown, Store, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useSession } from "./session-provider";

/**
 * The outlet the person is working at, in the top bar. With one outlet it is
 * only a label (or nothing, when the outlet is simply the restaurant); with
 * several it opens a list to switch.
 */
export function OutletSwitcher() {
  const { session, outlet, setOutlet } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  if (!outlet) return null;
  const { outlets } = session;

  if (outlets.length === 1) {
    if (outlet.name === session.tenant.name) return null;
    return (
      <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-canvas px-2.5 py-1 text-xs font-medium text-muted ring-1 ring-line">
        <Store aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">{outlet.name}</span>
      </span>
    );
  }

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Outlet: ${outlet.name}. Switch outlet`}
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 max-w-full items-center gap-1.5 rounded-control border border-line bg-surface pl-2.5 pr-2 text-sm font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
      >
        <Store aria-hidden className="size-4 shrink-0 text-muted" />
        <span className="truncate">{outlet.name}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted" />
      </button>
      {open && (
        <div className="fixed inset-x-4 top-14 z-30 rounded-card border border-line bg-surface p-1.5 shadow-lg shadow-ink/10 sm:absolute sm:inset-x-auto sm:left-0 sm:top-11 sm:w-72">
          <p className="px-3 pb-1.5 pt-1 text-xs font-medium uppercase tracking-wide text-muted">Work at</p>
          <ul role="listbox" aria-label="Outlets" className="max-h-80 overflow-y-auto">
            {outlets.map((item) => {
              const current = item.id === outlet.id;
              return (
                <li key={item.id} role="option" aria-selected={current}>
                  <button
                    type="button"
                    onClick={() => {
                      setOutlet(item.id);
                      setOpen(false);
                    }}
                    className={cn("flex min-h-11 w-full items-center gap-2.5 rounded-control px-3 py-2 text-left text-sm hover:bg-canvas", current ? "font-semibold text-ink" : "font-normal text-ink")}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{item.name}</span>
                      <span className="block font-mono text-xs font-normal text-muted">{item.code}</span>
                    </span>
                    {current && <Check aria-hidden className="size-4 shrink-0 text-brand" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Tells a staff member with no outlet why there is nothing to work with. */
export function NoOutletBanner() {
  const { session } = useSession();
  if (session.outlets.length > 0) return null;
  const owner = session.user.role === "owner";
  return (
    <div role="status" className="flex gap-2.5 border-b border-warning/25 bg-warning-soft px-4 py-3 text-sm text-ink lg:px-6">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
      <p>
        {owner
          ? "No outlet is active. Reactivate an outlet on the Outlets screen to take orders and make bills."
          : "You are not assigned to an outlet yet, so there is nothing to work with here. Ask your manager or the owner to assign you to one."}
      </p>
    </div>
  );
}
