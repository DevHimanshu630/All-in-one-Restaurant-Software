"use client";

import { CircleAlert, Info, TriangleAlert, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { listNotices, type Notice } from "@/lib/platform";

const KEY = "rms.notices.closed";
const LOOK = {
  info: { icon: Info, bar: "border-brand/25 bg-brand-soft", tint: "text-brand" },
  warning: { icon: TriangleAlert, bar: "border-warning/25 bg-warning-soft", tint: "text-warning" },
  critical: { icon: CircleAlert, bar: "border-danger/25 bg-danger-soft", tint: "text-danger" },
};

function closedIds(): string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Announcements from the RMS team, above every page. Someone who has read one
 * can close it on this device; an urgent one stays until it ends. They are
 * asked for again on each page change and every few minutes, so a new one
 * reaches a screen that is left open all day.
 */
export function PlatformNotices() {
  const pathname = usePathname();
  const [notices, setNotices] = useState<Notice[]>([]);
  // Read once, on the device: this is only ever shown after sign-in, in the browser.
  const [closed, setClosed] = useState<string[]>(() => (typeof window === "undefined" ? [] : closedIds()));
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 5 * 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    // A banner is never worth an error message: on failure keep what is shown.
    listNotices(controller.signal)
      .then(setNotices)
      .catch(() => undefined);
    return () => controller.abort();
  }, [pathname, tick]);

  const shown = notices.filter((n) => n.level === "critical" || !closed.includes(n.id));
  if (shown.length === 0) return null;

  const close = (id: string) => {
    // Only the live ones are remembered, so the list never grows without end.
    const next = [...closed.filter((c) => notices.some((n) => n.id === c)), id];
    setClosed(next);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Private browsing: closed until the page is reloaded.
    }
  };

  return (
    <>
      {shown.map((notice) => {
        const { icon: Icon, bar, tint } = LOOK[notice.level];
        return (
          <div key={notice.id} role={notice.level === "critical" ? "alert" : "status"} className={cn("flex items-start gap-2.5 border-b px-4 py-2.5 text-sm text-ink lg:px-6", bar)}>
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tint)} />
            <p className="min-w-0 flex-1">
              <span className="font-medium">{notice.title}</span>
              <span className="whitespace-pre-line"> {notice.body}</span>
            </p>
            {notice.level !== "critical" && (
              <button
                type="button"
                aria-label={`Close: ${notice.title}`}
                onClick={() => close(notice.id)}
                className="-my-1 -mr-1.5 flex size-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-ink/5 hover:text-ink"
              >
                <X aria-hidden className="size-4" />
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}
