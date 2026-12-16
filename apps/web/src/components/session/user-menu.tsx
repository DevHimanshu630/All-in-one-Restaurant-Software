"use client";

import { KeyRound, LogOut, MonitorSmartphone } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ROLE_LABELS } from "@/lib/auth";
import { useSession } from "./session-provider";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts.at(-1)![0] : "")).toUpperCase();
}

/** The signed-in person in the top bar, with sign out. */
export function UserMenu() {
  const { session, signOut } = useSession();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const { user, tenant } = session;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 items-center gap-2.5 rounded-control pl-1.5 pr-2.5 hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
      >
        <span className="flex size-8 items-center justify-center rounded-full bg-sidebar text-xs font-semibold text-white">
          {initials(user.name)}
        </span>
        <span className="hidden text-left leading-tight sm:block">
          <span className="block max-w-40 truncate text-sm font-medium text-ink">{user.name}</span>
          <span className="block text-xs text-muted">{ROLE_LABELS[user.role]}</span>
        </span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-12 z-30 w-64 rounded-card border border-line bg-surface p-1.5 shadow-lg shadow-ink/10"
        >
          <div className="px-3 py-2.5">
            <p className="truncate text-sm font-medium text-ink">{user.name}</p>
            <p className="truncate text-sm text-muted">{user.email ?? user.mobile}</p>
            <p className="mt-1.5 truncate text-xs text-muted">
              {tenant.name} · {ROLE_LABELS[user.role]}
            </p>
          </div>
          <div className="my-1 border-t border-line" />
          <Link
            href="/devices"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex h-10 w-full items-center gap-2.5 rounded-control px-3 text-sm text-ink hover:bg-canvas"
          >
            <MonitorSmartphone aria-hidden className="size-4 text-muted" />
            Signed-in devices
          </Link>
          <Link
            href="/change-password"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex h-10 w-full items-center gap-2.5 rounded-control px-3 text-sm text-ink hover:bg-canvas"
          >
            <KeyRound aria-hidden className="size-4 text-muted" />
            Change password
          </Link>
          <button
            type="button"
            role="menuitem"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              void signOut();
            }}
            className="flex h-10 w-full items-center gap-2.5 rounded-control px-3 text-sm text-ink hover:bg-canvas disabled:opacity-60"
          >
            <LogOut aria-hidden className="size-4 text-muted" />
            {signingOut ? "Signing out" : "Sign out"}
          </button>
        </div>
      )}
    </div>
  );
}
