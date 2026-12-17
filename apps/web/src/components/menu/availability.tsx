"use client";

import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { getOutletMenu, type OutletMenu, type OutletMenuItem, setItemAvailability, soldOutText } from "@/lib/outlet-menu";
import { FoodMark } from "./food-mark";

function List({ outletId, outletName }: { outletId: string; outletName: string }) {
  const [menu, setMenu] = useState<OutletMenu>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState("");
  const [onlyOut, setOnlyOut] = useState(false);
  const [asking, setAsking] = useState<OutletMenuItem>();
  const [busy, setBusy] = useState<string>();
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string }>();

  useEffect(() => {
    const controller = new AbortController();
    getOutletMenu(outletId, controller.signal)
      .then(setMenu)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [outletId, reload]);

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The items could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!menu) return <Spinner label="Loading" />;

  async function change(item: OutletMenuItem, available: boolean, untilEndOfDay = false) {
    setBusy(item.id);
    setNotice(undefined);
    setAsking(undefined);
    try {
      const result = await setItemAvailability(outletId, item.id, available, untilEndOfDay);
      setNotice({ tone: "success", text: available ? `${item.name} is available again.` : `${item.name} is marked sold out${result.until ? " for today" : ""}.` });
      setReload((n) => n + 1);
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof ApiError ? error.message : "Something went wrong. Please try again." });
    } finally {
      setBusy(undefined);
    }
  }

  const query = search.trim().toLowerCase();
  const soldOut = menu.categories.flatMap((c) => c.items).filter((i) => i.unavailableReason === "sold_out").length;
  const shown = menu.categories
    .map((category) => ({
      ...category,
      items: category.items.filter((item) => (!onlyOut || item.unavailableReason === "sold_out") && (query === "" || item.name.toLowerCase().includes(query) || (item.code ?? "").toLowerCase().includes(query))),
    }))
    .filter((category) => category.items.length > 0);

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex h-11 w-full items-center gap-2 rounded-control border border-line bg-surface px-3 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand sm:max-w-xs">
          <Search aria-hidden className="size-4 shrink-0 text-muted" />
          <span className="sr-only">Search items</span>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or short code" className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted/70" />
        </label>
        <button type="button" aria-pressed={onlyOut} onClick={() => setOnlyOut((v) => !v)} className={cn("h-10 self-start rounded-full border px-4 text-sm font-medium", onlyOut ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}>
          Sold out only ({soldOut})
        </button>
      </div>

      {notice && (
        <div role="status" className={cn("mb-4 rounded-control border px-4 py-3 text-sm text-ink", notice.tone === "success" ? "border-success/25 bg-success-soft" : "border-danger/25 bg-danger-soft")}>
          {notice.text}
        </div>
      )}

      {shown.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <p className="font-medium text-ink">{menu.categories.length === 0 ? `${outletName} has nothing on its menu yet` : onlyOut && query === "" ? "Nothing is sold out" : "No item matches"}</p>
          <p className="mt-1 text-sm text-muted">{menu.categories.length === 0 ? "Items appear here once the menu is set up." : onlyOut && query === "" ? "Everything on the menu can be ordered." : "Try a different search."}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {shown.map((category) => (
            <section key={category.id} className="rounded-card border border-line bg-surface">
              <h2 className="border-b border-line px-5 py-3 text-base font-semibold text-ink">{category.name}</h2>
              <ul className="divide-y divide-line">
                {category.items.map((item) => {
                  const out = item.unavailableReason === "sold_out";
                  return (
                    <li key={item.id} className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3", out && "bg-warning-soft/40")}>
                      <div className="flex min-w-0 flex-1 basis-44 items-start gap-2.5">
                        <FoodMark type={item.foodType} className="mt-0.5" />
                        <div className="min-w-0">
                          <p className="truncate text-[15px] font-medium text-ink">{item.name}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                            {item.code && <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-ink ring-1 ring-line">{item.code}</span>}
                            {out ? <Badge tone="warning">{soldOutText(item.availableAgainAt)}</Badge> : item.unavailableReason === "not_served_now" ? <Badge>Not served at this hour</Badge> : <Badge tone="success">Available</Badge>}
                          </p>
                        </div>
                      </div>
                      {out ? (
                        <Button variant="secondary" loading={busy === item.id} onClick={() => void change(item, true)} aria-label={`${item.name}: back in stock`}>
                          Back in stock
                        </Button>
                      ) : (
                        <Button variant="secondary" loading={busy === item.id} onClick={() => setAsking(item)} aria-label={`${item.name}: mark sold out`}>
                          Mark sold out
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {asking && (
        <Dialog open onClose={() => setAsking(undefined)} title={`${asking.name} is sold out`} description={`Staff at ${outletName} will see it as not available and cannot add it to an order. Other outlets are not affected.`}>
          <div className="space-y-2 pb-5">
            <button type="button" onClick={() => void change(asking, false, true)} className="flex w-full flex-col rounded-control border border-line p-3.5 text-left hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
              <span className="text-[15px] font-medium text-ink">For today</span>
              <span className="text-sm text-muted">It comes back by itself when the business day ends.</span>
            </button>
            <button type="button" onClick={() => void change(asking, false, false)} className="flex w-full flex-col rounded-control border border-line p-3.5 text-left hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
              <span className="text-[15px] font-medium text-ink">Until I switch it back</span>
              <span className="text-sm text-muted">It stays sold out until someone marks it back in stock.</span>
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function Availability() {
  const { outlet } = useSession();
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6">
        <PageHeader title="Availability" description={outlet ? `What ${outlet.name} has run out of. Mark an item sold out so nobody takes an order for it.` : "What your outlet has run out of."} />
      </div>
      {outlet ? (
        // A different outlet is a different list: start again when the outlet is switched.
        <List key={outlet.id} outletId={outlet.id} outletName={outlet.name} />
      ) : (
        <div className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">You are not assigned to an outlet</p>
          <p className="mt-1 text-sm text-muted">Ask your manager or the owner to assign you to one.</p>
        </div>
      )}
    </div>
  );
}

export function AvailabilityPage() {
  return (
    <RequirePermission permission="menu.availability">
      <Availability />
    </RequirePermission>
  );
}
