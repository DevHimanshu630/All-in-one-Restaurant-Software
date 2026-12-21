"use client";

import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { cn } from "@/lib/cn";

/**
 * A modal window built on the browser's own <dialog>, which keeps keyboard
 * focus inside it, closes on Escape and blocks the page behind.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  /** Buttons, right-aligned on desktop and full width on phones. */
  footer?: ReactNode;
  /** `lg` and `xl` for forms with a table of lines. */
  size?: "md" | "lg" | "xl";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        // A click on the dimmed area outside the panel closes the dialog.
        if (event.target === ref.current) onClose();
      }}
      className={cn("m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] rounded-card", size === "xl" ? "max-w-4xl" : size === "lg" ? "max-w-2xl" : "max-w-md", " border border-line bg-surface p-0 text-ink shadow-2xl shadow-ink/20 backdrop:bg-ink/50 open:flex open:flex-col")}
    >
      {open && (
        <>
          <div className="flex items-start justify-between gap-4 px-5 pt-5">
            <div>
              <h2 id={titleId} className="text-lg font-semibold">
                {title}
              </h2>
              {description && <p className="mt-1 text-sm text-muted">{description}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-1.5 -mt-1 flex size-9 shrink-0 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
            >
              <X aria-hidden className="size-5" />
            </button>
          </div>
          {children && <div className="min-h-0 overflow-y-auto px-5 pt-4">{children}</div>}
          {footer && (
            <div className="mt-5 flex flex-col-reverse gap-2 border-t border-line bg-canvas/60 px-5 py-3.5 sm:flex-row sm:justify-end">
              {footer}
            </div>
          )}
          {!footer && <div className="h-5" />}
        </>
      )}
    </dialog>
  );
}
