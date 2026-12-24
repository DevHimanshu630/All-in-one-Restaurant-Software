"use client";

import { History, Plus, Search, ShoppingBag, Wallet, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FoodMark } from "@/components/menu/food-mark";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import {
  addBillLine,
  type Bill,
  type BillingSetup,
  type BillLine,
  type BillSummary,
  billTitle,
  cancelBill,
  finaliseBill,
  createBill,
  getBill,
  getBillingSetup,
  listOpenBills,
  payBill,
  recordPrint,
  type PaymentInput,
  needsChoices,
  priceLabel,
  removeBillLine,
  searchItems,
  setBillDiscount,
  setBillServiceCharge,
  unitsOn,
  updateBill,
  updateBillLine,
} from "@/lib/bills";
import { cn } from "@/lib/cn";
import { type Channel, fileUrl } from "@/lib/menu";
import { formatInr } from "@/lib/money";
import { CHANNEL_LABELS, getOutletMenu, type OutletMenu, type OutletMenuItem } from "@/lib/outlet-menu";
import { CustomerDialog, DiscountDialog, ReasonDialog } from "./bill-dialogs";
import { BillPanel } from "./bill-panel";
import { usePrint } from "./bill-print";
import { type Chosen, ItemChooser } from "./item-chooser";
import { PaymentDialog } from "./payment-dialog";

const CANCEL_REASONS = ["Guest left", "Wrong order", "Duplicate bill", "Test bill"];
const VOID_REASONS = ["Guest changed mind", "Wrong item", "Not available", "Complaint"];
const SERVICE_REASONS = ["Guest asked", "Complaint", "Staff meal"];

type Asking =
  | { kind: "choose"; item: OutletMenuItem }
  | { kind: "line-discount"; line: BillLine }
  | { kind: "bill-discount" }
  | { kind: "void"; line: BillLine }
  | { kind: "reduce"; line: BillLine; quantity: number }
  | { kind: "service" }
  | { kind: "customer" }
  | { kind: "print" }
  | { kind: "pay"; title: string; duePaise: number; paidPaise: number; billId?: string }
  | { kind: "cancel" };

const billKey = (outletId: string) => `rms.pos.bill.${outletId}`;
const errorText = (error: unknown) => (error instanceof ApiError ? (error.details[0]?.message ?? error.message) : "Something went wrong. Please try again.");

export function ItemCard({ item, count, active, onPick }: { item: OutletMenuItem; count: number; /** Marked as the one Enter will add. */ active: boolean; onPick: () => void }) {
  const reason = item.available ? undefined : item.unavailableReason === "sold_out" ? "Sold out" : "Not served now";
  return (
    <button
      type="button"
      disabled={!item.available}
      onClick={onPick}
      aria-label={`${item.name}, ${priceLabel(item)}${reason ? `, ${reason.toLowerCase()}` : ""}`}
      className={cn(
        "relative flex min-h-24 flex-col justify-between gap-2 overflow-hidden rounded-card border bg-surface p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand",
        item.available ? "border-line hover:border-brand/60 hover:bg-brand-soft/40 active:bg-brand-soft" : "cursor-not-allowed border-line/70 opacity-60",
        count > 0 && "border-brand/60",
        active && "border-brand ring-2 ring-brand/40",
      )}
      data-active={active || undefined}
    >
      <span className="flex items-start gap-2.5">
        {item.image && (
          // eslint-disable-next-line @next/next/no-img-element -- stored photos are already sized by the API
          <img src={fileUrl(item.image.thumbUrl)} alt="" loading="lazy" className="size-12 shrink-0 rounded-control object-cover ring-1 ring-line" />
        )}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-[15px] font-medium leading-snug text-ink">{item.name}</span>
          {item.code && <span className="mt-0.5 block font-mono text-[11px] text-muted">{item.code}</span>}
        </span>
        {count > 0 && (
          <span aria-hidden className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-brand px-1.5 text-xs font-semibold tabular-nums text-on-brand">
            {count}
          </span>
        )}
      </span>
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-semibold tabular-nums text-ink">
          <FoodMark type={item.foodType} decorative className="size-3.5" />
          {priceLabel(item)}
        </span>
        {reason && <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning">{reason}</span>}
      </span>
    </button>
  );
}

function Pos({ outletId, outletName }: { outletId: string; outletName: string }) {
  const [setup, setSetup] = useState<BillingSetup>();
  const [failed, setFailed] = useState(false);
  const [bills, setBills] = useState<BillSummary[]>([]);
  const [bill, setBillState] = useState<Bill>();
  const [newOrderType, setNewOrderType] = useState<Channel>();
  const [draftTable, setDraftTable] = useState("");
  const [menu, setMenu] = useState<OutletMenu>();
  const [menuFailed, setMenuFailed] = useState(false);
  const [menuReload, setMenuReload] = useState(0);
  const [categoryId, setCategoryId] = useState<string>();
  const [search, setSearchText] = useState("");
  /** Which search result the arrow keys are on. */
  const [cursor, setCursor] = useState(0);
  const setSearch = (text: string) => {
    setSearchText(text);
    setCursor(0);
  };
  const [asking, setAsking] = useState<Asking>();
  const [notice, setNotice] = useState<string>();
  const [pending, setPending] = useState(0);
  const [showBill, setShowBill] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { print, host: printHost } = usePrint();
  /** The bill as the last finished change left it; changes run one after another against it. */
  const current = useRef<Bill | undefined>(undefined);
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  const setBill = useCallback(
    (next: Bill | undefined) => {
      // A cancelled or fully paid bill is finished with: the screen goes back to a new bill.
      const open = next && next.status !== "cancelled" && next.status !== "paid" ? next : undefined;
      current.current = open;
      setBillState(open);
      try {
        if (open) sessionStorage.setItem(billKey(outletId), open.id);
        else sessionStorage.removeItem(billKey(outletId));
      } catch {
        // Private browsing can refuse storage; the bill is still in the open list.
      }
    },
    [outletId],
  );
  const refreshBills = useCallback(() => {
    listOpenBills(outletId)
      .then(setBills)
      .catch(() => undefined);
  }, [outletId]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([getBillingSetup(outletId, controller.signal), listOpenBills(outletId, controller.signal)])
      .then(async ([loadedSetup, open]) => {
        let remembered: string | null = null;
        try {
          remembered = sessionStorage.getItem(billKey(outletId));
        } catch {
          remembered = null;
        }
        const resume = open.find((b) => b.id === remembered);
        const resumed = resume ? await getBill(resume.id, controller.signal).catch(() => undefined) : undefined;
        if (controller.signal.aborted) return;
        setSetup(loadedSetup);
        setBills(open);
        if (resumed) setBill(resumed);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [outletId, setBill]);

  const orderType: Channel | undefined = bill?.orderType ?? newOrderType ?? setup?.orderTypes[0];

  useEffect(() => {
    if (!orderType) return;
    const controller = new AbortController();
    getOutletMenu(outletId, controller.signal, orderType)
      .then((loaded) => {
        setMenu(loaded);
        setMenuFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setMenuFailed(true);
      });
    return () => controller.abort();
  }, [outletId, orderType, menuReload]);

  // "/" jumps to the search box from anywhere on the screen, as on a till.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "/" && !typing && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /**
   * Runs a change on the bill after the changes before it, so fast taps never
   * overtake each other. Resolves to the error when the change fails; a quiet
   * change leaves showing it to the dialog that asked for it.
   */
  const run = useCallback(
    (work: (now: Bill | undefined) => Promise<Bill | undefined>, quiet = false): Promise<unknown> => {
      setPending((n) => n + 1);
      const result = chain.current.then(async () => {
        try {
          setBill(await work(current.current));
          setNotice(undefined);
          refreshBills();
          return undefined;
        } catch (error) {
          if (!quiet) setNotice(errorText(error));
          if (error instanceof ApiError) {
            // The menu or the bill changed under us: show what is true now.
            if (error.code === "ITEM_UNAVAILABLE") setMenuReload((n) => n + 1);
            if ((error.status === 409 || error.status === 404) && current.current) {
              const id = current.current.id;
              setBill(await getBill(id).catch(() => undefined));
              refreshBills();
            }
          }
          return error ?? new Error("failed");
        } finally {
          setPending((n) => n - 1);
        }
      });
      chain.current = result;
      return result;
    },
    [refreshBills, setBill],
  );

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of bill?.lines ?? []) if (line.status === "active") map.set(line.itemId, (map.get(line.itemId) ?? 0) + line.quantity);
    return map;
  }, [bill]);

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">Billing could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!setup || !orderType) return <Spinner label="Loading" />;

  /** The bill to change: the open one, or a new one started with the chosen order type and table. */
  const ensure = async (now: Bill | undefined) => {
    if (now) return now;
    const started = await createBill(outletId, { orderType, tableLabel: orderType === "dine_in" && draftTable ? draftTable : undefined });
    // Shown at once, so the bill stays even if the change that follows fails.
    setBill(started);
    return started;
  };

  const addItem = (item: OutletMenuItem, chosen?: Chosen) =>
    run(async (now) => {
      const target = await ensure(now);
      return addBillLine(target.id, { itemId: item.id, variantId: chosen?.variantId, modifiers: chosen?.modifiers, quantity: chosen?.quantity });
    });

  /** Records one part of the payment. Rejects with the error, so the payment window can show it. */
  const pay = (input: PaymentInput) =>
    new Promise<Bill>((resolve, reject) => {
      void run(async (now) => {
        if (!now) throw new Error("no bill");
        const paid = await payBill(now.id, input);
        resolve(paid);
        return paid;
      }, true).then((error) => error && reject(error as Error));
    });

  /** Loads the bill again after a payment link changed it: issued when the link was made, paid when the guest paid. */
  const reloadBill = () =>
    new Promise<Bill>((resolve, reject) => {
      void run(async (now) => {
        if (!now) throw new Error("no bill");
        const fresh = await getBill(now.id);
        resolve(fresh);
        return fresh;
      }, true).then((error) => error && reject(error as Error));
    });

  /** Sends an issued bill to the printer. Every print after the first is marked a duplicate. */
  async function printBill(target: Bill) {
    try {
      const result = await recordPrint(target.id);
      print({ kind: "bill", bill: result.bill, paper: setup?.receiptPaper ?? "80mm", duplicate: result.duplicate });
    } catch (error) {
      setNotice(`The bill could not be printed. ${errorText(error)} The bill itself is not affected: try again.`);
    }
  }

  function pick(item: OutletMenuItem) {
    if (!item.available) return;
    if (bill?.order) return setNotice(`This bill is for order #${bill.order.number}. Add or change items on the order, so the kitchen is told too.`);
    if (bill && bill.status !== "draft") return setNotice("This bill has been issued, so items cannot be added to it. Take its payment, or start a new bill.");
    if (needsChoices(item)) setAsking({ kind: "choose", item });
    else void addItem(item);
  }

  function startNew() {
    setBill(undefined);
    setDraftTable("");
    setNewOrderType(undefined);
    setShowBill(false);
    setNotice(undefined);
  }

  function open(summary: BillSummary) {
    if (summary.id === bill?.id) return setShowBill(true);
    setNotice(undefined);
    void run(() => getBill(summary.id));
  }

  function changeOrderType(type: Channel) {
    setCategoryId(undefined);
    if (bill) void run((now) => (now ? updateBill(now.id, { orderType: type }) : Promise.resolve(now)));
    else setNewOrderType(type);
  }

  function changeTable(table: string) {
    if (bill) void run((now) => (now ? updateBill(now.id, { tableLabel: table }) : Promise.resolve(now)));
    else setDraftTable(table);
  }

  function removeLine(line: BillLine) {
    // What the kitchen has already seen is voided with a reason, not just taken off.
    if (line.sentToKitchen) setAsking({ kind: "void", line });
    else void run((now) => (now ? removeBillLine(now.id, line.id) : Promise.resolve(now)));
  }

  function cancel() {
    if (!bill) return;
    // An empty bill is nothing to explain: it is discarded straight away.
    if (bill.lines.length === 0) void run((now) => (now ? cancelBill(now.id, "Empty bill") : Promise.resolve(now)));
    else setAsking({ kind: "cancel" });
  }

  const allItems = menu?.categories.flatMap((c) => c.items) ?? [];
  const query = search.trim();
  const shown = query !== "" ? searchItems(allItems, query) : categoryId ? (menu?.categories.find((c) => c.id === categoryId)?.items ?? []) : allItems;
  const matches = query !== "" ? shown.filter((item) => item.available) : [];
  const firstMatch = matches[Math.min(cursor, matches.length - 1)];
  const moveCursor = (by: number) => matches.length > 0 && setCursor((now) => (Math.min(now, matches.length - 1) + by + matches.length) % matches.length);
  const changeQuantity = (line: BillLine, quantity: number) => {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) return setNotice("Enter a whole number from 1 to 999. To take an item off the bill, use remove.");
    if (quantity === line.quantity) return;
    // Fewer of something the kitchen has seen is a void of the rest: it needs a reason.
    if (line.sentToKitchen && quantity < line.quantity) return setAsking({ kind: "reduce", line, quantity });
    void run((now) => (now ? updateBillLine(now.id, line.id, { quantity }) : Promise.resolve(now)));
  };
  const drafts = bills;
  const units = bill ? unitsOn(bill) : 0;
  const quiet = (work: (now: Bill) => Promise<Bill | undefined>) => run((now) => (now ? work(now) : Promise.resolve(now)), true);
  const chipClass = (on: boolean) =>
    cn("h-10 shrink-0 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", on ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink hover:bg-canvas");

  return (
    <div className="-m-4 flex flex-col lg:-m-6 lg:h-[calc(100dvh-3.5rem)] lg:flex-row">
      <section aria-label="Menu" className={cn("flex min-w-0 flex-1 flex-col lg:min-h-0", bill && units > 0 ? "pb-24 lg:pb-0" : "")}>
        <div className="flex items-center gap-2 overflow-x-auto border-b border-line bg-surface px-4 py-2.5 lg:px-6" aria-label="Open bills">
          <button type="button" onClick={startNew} aria-pressed={!bill} className={cn("flex h-10 shrink-0 items-center gap-1.5 rounded-control border px-3.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-brand", !bill ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-ink hover:bg-canvas")}>
            <Plus aria-hidden className="size-4" />
            New bill
          </button>
          {drafts.map((summary) => (
            <button
              key={summary.id}
              type="button"
              onClick={() => open(summary)}
              aria-pressed={summary.id === bill?.id}
              className={cn("flex h-10 shrink-0 items-center gap-2 rounded-control border px-3.5 text-sm focus-visible:outline-2 focus-visible:outline-brand", summary.id === bill?.id ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-ink hover:bg-canvas")}
            >
              <span className="max-w-32 truncate font-medium">{billTitle(summary)}</span>
              {summary.status === "draft" ? (
                <span className="tabular-nums text-muted">{formatInr(summary.totalPaise, { trim: true })}</span>
              ) : (
                <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium tabular-nums text-warning">Due {formatInr(summary.duePaise, { trim: true })}</span>
              )}
            </button>
          ))}
          {drafts.length === 0 && <p className="truncate text-sm text-muted">No open bills at {outletName}</p>}
          <Link href="/pos/history" className="ml-auto flex h-10 shrink-0 items-center gap-1.5 rounded-control border border-line bg-surface px-3.5 text-sm font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
            <History aria-hidden className="size-4 text-muted" />
            History
          </Link>
          <Link href="/pos/cash-register" className="flex h-10 shrink-0 items-center gap-1.5 rounded-control border border-line bg-surface px-3.5 text-sm font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
            <Wallet aria-hidden className="size-4 text-muted" />
            Cash register
          </Link>
        </div>

        <div className="space-y-3 px-4 pt-4 lg:px-6">
          <label className="flex h-12 items-center gap-2.5 rounded-control border border-line bg-surface px-3.5 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand">
            <Search aria-hidden className="size-[18px] shrink-0 text-muted" />
            <span className="sr-only">Search items</span>
            <input
              ref={searchRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && query !== "" && firstMatch) {
                  e.preventDefault();
                  pick(firstMatch);
                  setSearch("");
                }
                if (e.key === "Escape") setSearch("");
                if (query !== "" && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  moveCursor(e.key === "ArrowDown" ? 1 : -1);
                }
              }}
              placeholder="Search by name or short code"
              autoComplete="off"
              className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted/70"
            />
            {search !== "" ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearch("");
                  searchRef.current?.focus();
                }}
                className="-mr-1.5 flex size-9 shrink-0 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
              >
                <X aria-hidden className="size-[18px]" />
              </button>
            ) : (
              <kbd className="hidden rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-muted lg:block">/</kbd>
            )}
          </label>
          {query === "" && (menu?.categories.length ?? 0) > 1 && (
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-wrap lg:px-0" role="group" aria-label="Categories">
              <button type="button" aria-pressed={!categoryId} onClick={() => setCategoryId(undefined)} className={chipClass(!categoryId)}>
                All
              </button>
              {menu?.categories.map((category) => (
                <button key={category.id} type="button" aria-pressed={categoryId === category.id} onClick={() => setCategoryId(category.id)} className={chipClass(categoryId === category.id)}>
                  {category.name}
                </button>
              ))}
            </div>
          )}
          {notice && (
            <div role="alert" className="flex items-start justify-between gap-3 rounded-control border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-ink">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(undefined)} className="shrink-0 font-medium text-danger underline-offset-2 hover:underline">
                Dismiss
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 px-4 py-4 lg:min-h-0 lg:overflow-y-auto lg:px-6">
          {menuFailed ? (
            <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
              <p className="font-medium text-ink">The menu could not be loaded</p>
              <button type="button" onClick={() => setMenuReload((n) => n + 1)} className="mt-2 text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
                Try again
              </button>
            </div>
          ) : !menu ? (
            <Spinner label="Loading the menu" />
          ) : shown.length === 0 ? (
            <div className="rounded-card border border-line bg-surface p-10 text-center">
              <p className="font-medium text-ink">{allItems.length === 0 ? `Nothing is on the ${CHANNEL_LABELS[orderType].toLowerCase()} menu of ${outletName}` : "No items found"}</p>
              <p className="mt-1 text-sm text-muted">{allItems.length === 0 ? "Items appear here once the menu is set up for this outlet." : "Try a different name or short code."}</p>
            </div>
          ) : (
            <>
              {query !== "" && firstMatch && (
                <p className="mb-3 text-sm text-muted">
                  Press <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px]">Enter</kbd> to add {firstMatch.name}.{matches.length > 1 && " Use ↑ and ↓ to choose another."}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                {shown.map((item) => (
                  <ItemCard key={item.id} item={item} count={counts.get(item.id) ?? 0} active={item === firstMatch} onPick={() => pick(item)} />
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      <aside aria-label="Bill" className={cn("border-line bg-surface lg:static lg:flex lg:w-[25rem] lg:shrink-0 lg:flex-col lg:border-l xl:w-[27rem]", showBill ? "fixed inset-0 z-40 flex flex-col" : "hidden")}>
        <BillPanel
          bill={bill}
          orderType={orderType}
          orderTypes={setup.orderTypes}
          draftTable={draftTable}
          busy={pending > 0}
          onOrderType={changeOrderType}
          onTable={changeTable}
          onQuantity={changeQuantity}
          onRemove={removeLine}
          onLineDiscount={(line) => setAsking({ kind: "line-discount", line })}
          onBillDiscount={() => setAsking({ kind: "bill-discount" })}
          onServiceCharge={(apply) => (apply ? void run((now) => (now ? setBillServiceCharge(now.id, true) : Promise.resolve(now))) : setAsking({ kind: "service" }))}
          onCustomer={() => setAsking({ kind: "customer" })}
          onCancel={cancel}
          onPay={() => {
            if (!bill) return;
            // Nothing to collect: the bill is issued and closed in one step.
            if (bill.amounts.duePaise === 0) void run((now) => (now ? finaliseBill(now.id) : Promise.resolve(now)));
            else setAsking({ kind: "pay", title: billTitle(bill), duePaise: bill.amounts.duePaise, paidPaise: bill.amounts.paidPaise, billId: bill.id });
          }}
          onPrint={() => {
            if (!bill) return;
            // Printing a bill issues it, which fixes its items: ask first.
            if (bill.status === "draft") setAsking({ kind: "print" });
            else void printBill(bill);
          }}
          onBack={() => setShowBill(false)}
        />
      </aside>

      {bill && units > 0 && !showBill && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface p-3 shadow-[0_-4px_16px_rgba(22,25,29,0.08)] lg:hidden">
          <button type="button" onClick={() => setShowBill(true)} className="flex h-13 w-full items-center justify-between gap-3 rounded-control bg-brand px-4 text-on-brand hover:bg-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
            <span className="flex items-center gap-2 text-[15px] font-semibold">
              <ShoppingBag aria-hidden className="size-5" />
              View bill · {units} {units === 1 ? "item" : "items"}
            </span>
            <span className="text-lg font-bold tabular-nums">{formatInr(bill.amounts.totalPaise)}</span>
          </button>
        </div>
      )}

      {asking?.kind === "choose" && (
        <ItemChooser
          item={asking.item}
          onClose={() => setAsking(undefined)}
          onAdd={(chosen) => {
            void addItem(asking.item, chosen);
            setAsking(undefined);
          }}
        />
      )}
      {asking?.kind === "line-discount" && bill && (
        <DiscountDialog
          title={`Discount on ${asking.line.name}`}
          ofPaise={asking.line.grossPaise}
          current={asking.line.discount}
          limitBps={setup.discountLimitBps}
          onClose={() => setAsking(undefined)}
          save={(discount) => quiet((now) => updateBillLine(now.id, asking.line.id, { discount }))}
        />
      )}
      {asking?.kind === "bill-discount" && bill && (
        <DiscountDialog
          title="Discount on the bill"
          ofPaise={bill.amounts.grossPaise - bill.amounts.itemDiscountPaise}
          current={bill.discount}
          limitBps={setup.discountLimitBps}
          onClose={() => setAsking(undefined)}
          save={(discount) => quiet((now) => setBillDiscount(now.id, discount))}
        />
      )}
      {asking?.kind === "void" && (
        <ReasonDialog
          title={`Void ${asking.line.name}?`}
          description="It was already sent to the kitchen. It stays on the bill as a void, with your reason, and is not charged."
          reasons={VOID_REASONS}
          confirm="Void item"
          danger
          onClose={() => setAsking(undefined)}
          save={(reason) => quiet((now) => removeBillLine(now.id, asking.line.id, reason))}
        />
      )}
      {asking?.kind === "reduce" && (
        <ReasonDialog
          title={`Reduce ${asking.line.name} from ${asking.line.quantity} to ${asking.quantity}?`}
          description="It was already sent to the kitchen. The change is recorded with your reason."
          reasons={VOID_REASONS}
          confirm="Reduce quantity"
          danger
          onClose={() => setAsking(undefined)}
          save={(reason) => quiet((now) => updateBillLine(now.id, asking.line.id, { quantity: asking.quantity, reason }))}
        />
      )}
      {asking?.kind === "service" && (
        <ReasonDialog
          title="Remove the service charge?"
          description="A guest may ask for it to be taken off. This is recorded with your reason."
          reasons={SERVICE_REASONS}
          confirm="Remove charge"
          onClose={() => setAsking(undefined)}
          save={(reason) => quiet((now) => setBillServiceCharge(now.id, false, reason))}
        />
      )}
      {asking?.kind === "cancel" && bill && (
        <ReasonDialog
          title="Cancel this bill?"
          description={`${billTitle(bill)}, ${formatInr(bill.amounts.totalPaise)}. The bill is kept as cancelled, with your reason. This cannot be undone.`}
          reasons={CANCEL_REASONS}
          confirm="Cancel bill"
          danger
          onClose={() => setAsking(undefined)}
          save={async (reason) => {
            const failed = await quiet((now) => cancelBill(now.id, reason));
            if (!failed) setShowBill(false);
            return failed;
          }}
        />
      )}
      {asking?.kind === "pay" && (
        <PaymentDialog
          title={asking.title}
          duePaise={asking.duePaise}
          paidPaise={asking.paidPaise}
          methods={setup.paymentMethods}
          outletId={outletId}
          pay={pay}
          online={asking.billId ? { billId: asking.billId, refresh: reloadBill } : undefined}
          onPrint={(paid) => void printBill(paid)}
          autoPrint={setup.printAfterPayment}
          onClose={() => setAsking(undefined)}
          onDone={() => {
            setAsking(undefined);
            setShowBill(false);
            setDraftTable("");
            setNewOrderType(undefined);
          }}
        />
      )}
      {asking?.kind === "print" && bill && (
        <Dialog
          open
          onClose={() => setAsking(undefined)}
          title="Print this bill?"
          description="Printing gives the bill its number. After that its items, quantities and discounts cannot be changed; only payment, or a cancellation by a manager."
          footer={
            <>
              <Button variant="secondary" onClick={() => setAsking(undefined)}>
                Not yet
              </Button>
              <Button
                onClick={() => {
                  setAsking(undefined);
                  void run(async (now) => {
                    if (!now) return now;
                    const issued = await finaliseBill(now.id);
                    // A bill that came to nothing is closed by issuing it; it is still printed.
                    void printBill(issued);
                    return issued;
                  });
                }}
              >
                Issue and print
              </Button>
            </>
          }
        />
      )}
      {printHost}
      {asking?.kind === "customer" && (
        <CustomerDialog
          bill={bill ?? { customerName: null, customerPhone: null, customerGstin: null, notes: null }}
          onClose={() => setAsking(undefined)}
          save={(input) =>
            run(async (now) => {
              const target = await ensure(now);
              return updateBill(target.id, input);
            }, true)
          }
        />
      )}
    </div>
  );
}

function PosForOutlet() {
  const { outlet } = useSession();
  if (!outlet) {
    return (
      <div className="mx-auto max-w-md rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">You are not assigned to an outlet</p>
        <p className="mt-1 text-sm text-muted">Ask your manager or the owner to assign you to one. Bills are made at an outlet.</p>
      </div>
    );
  }
  // A different outlet has its own menu, prices and bills: start again when it is switched.
  return <Pos key={outlet.id} outletId={outlet.id} outletName={outlet.name} />;
}

export function PosPage() {
  return (
    <RequirePermission permission="billing.use">
      <PosForOutlet />
    </RequirePermission>
  );
}
