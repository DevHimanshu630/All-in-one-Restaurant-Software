"use client";

import { type LucideIcon, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

export interface ActionItem {
  label: string;
  icon: LucideIcon;
  /** A link; otherwise `onSelect` runs. */
  href?: string;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** The "…" button on a row, opening a short list of things to do with it. */
export function ActionMenu({ label, items, className }: { label: string; items: ActionItem[]; className?: string }) {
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

  if (items.length === 0) return null;
  const row = "flex h-10 w-full items-center gap-2.5 rounded-control px-3 text-left text-sm hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent";
  return (
    <div ref={ref} className={cn("relative", className)}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((v) => !v);
        }}
        className="flex size-9 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
      >
        <MoreHorizontal aria-hidden className="size-5" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-10 z-20 w-52 rounded-card border border-line bg-surface p-1.5 shadow-lg shadow-ink/10">
          {items.map(({ label: text, icon: Icon, href, onSelect, danger, disabled }) =>
            href ? (
              <Link key={text} href={href} role="menuitem" className={cn(row, "text-ink")}>
                <Icon aria-hidden className="size-4 text-muted" />
                {text}
              </Link>
            ) : (
              <button
                key={text}
                type="button"
                role="menuitem"
                disabled={disabled}
                onClick={(event) => {
                  event.stopPropagation();
                  setOpen(false);
                  onSelect?.();
                }}
                className={cn(row, danger ? "text-danger" : "text-ink")}
              >
                <Icon aria-hidden className={cn("size-4", danger ? "text-danger" : "text-muted")} />
                {text}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
