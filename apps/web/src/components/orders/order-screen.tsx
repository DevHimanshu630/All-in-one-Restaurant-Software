"use client";

import { ArrowLeft, Ban, Banknote, ChefHat, Flame, Merge, Minus, Plus, Printer, Search, ShoppingBag, Split, StickyNote, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FoodMark } from "@/components/menu/food-mark";
import { ReasonDialog } from "@/components/pos/bill-dialogs";
import { usePrint } from "@/components/pos/bill-print";
import { type Chosen, ItemChooser } from "@/components/pos/item-chooser";
import { ItemCard } from "@/components/pos/pos-page";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { can, readFormError } from "@/lib/auth";
import { needsChoices, searchItems } from "@/lib/bills";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { getTicket, KOT_STATUS_LABELS, KOT_STATUS_TONES, recordTicketPrint, servedWord, ticketAction } from "@/lib/kitchen";
import { type LiveEvent, useOutletEvents } from "@/lib/live";
import { formatInr } from "@/lib/money";
import {
  addOrderItems,
  billOrder,
  cancelOrder,
  type DiningTable,
  elapsed,
  eventText,
  getOrder,
  getOrderSetup,
  itemChoices,
  LIVE,
  listTables,
  mergeOrders,
  nextStep,
  saveCustomer,
  type Order,
  type OrderItem,
  type OrderSetup,
  orderNumber,
  orderPlace,
  removeOrderItem,
  STATUS_TONES, statusLabel,
  sendOrder,
  setOrderPriority,
  setOrderStatus,
  splitOrder,
  transferOrder,
  updateOrder,
  updateOrderItem,
} from "@/lib/orders";
import { CHANNEL_LABELS, getOutletMenu, type OutletMenu, type OutletMenuItem } from "@/lib/outlet-menu";
import { DeliveryDetails } from "./delivery-panel";
import { MergeDialog, SplitDialog } from "./merge-split";
import { CustomerSearch } from "./new-order";

const CANCEL_REASONS = ["Guests left", "Taken by mistake", "Duplicate order", "Kitchen cannot make it"];
const ITEM_REASONS = ["Guest changed mind", "Wrong item", "Not available", "Complaint"];
/** Changes arrive live; this is the fallback for an update lost on a poor network. */
const REFRESH_MS = 30_000;
/** Tells the page that the address now names another order. */
const ORDER_CHANGED = "rms:order-changed";

type Asking = { kind: "choose"; item: OutletMenuItem } | { kind: "cancel-item"; item: OrderItem } | { kind: "reduce"; item: OrderItem; quantity: number } | { kind: "note"; item: OrderItem } | { kind: "details" } | { kind: "cancel" } | { kind: "merge" } | { kind: "split" };

const errorText = (error: unknown) => (error instanceof ApiError ? (error.details[0]?.message ?? error.message) : "Something went wrong. Please try again.");
const stepClass = "flex size-9 items-center justify-center text-ink hover:bg-canvas disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-brand";

function NoteDialog({ item, onClose, save }: { item: OrderItem; onClose: () => void; save: (note: string) => Promise<unknown> }) {
  const [note, setNote] = useState(item.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const failed = await save(note.trim());
    setBusy(false);
    if (failed) setError(errorText(failed));
    else onClose();
  }
  return (
    <Dialog open onClose={onClose} title={`Note for ${item.name}`} description="The kitchen sees this on the ticket.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {error && <FormAlert message={error} />}
        <TextField label="Note" optional autoFocus autoComplete="off" maxLength={120} placeholder="Less spicy, no onion…" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="flex flex-wrap gap-2" aria-label="Common notes">
          {["Less spicy", "Extra spicy", "No onion", "No garlic", "Less sugar"].map((option) => (
            <button key={option} type="button" onClick={() => setNote(option)} className="h-9 rounded-full border border-line bg-surface px-3.5 text-sm font-medium text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
              {option}
            </button>
          ))}
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Save note
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** The table, guests, waiter, customer and delivery details of an order. */
function DetailsDialog({ order, setup, tables, onClose, save }: { order: Order; setup: OrderSetup | undefined; tables: DiningTable[]; onClose: () => void; save: (input: Parameters<typeof updateOrder>[1], tableId: string | null | undefined) => Promise<unknown> }) {
  const [tableId, setTableId] = useState(order.table?.id ?? "");
  const [guests, setGuests] = useState(order.guests ? String(order.guests) : "");
  const [waiterId, setWaiterId] = useState(order.waiter?.id ?? "");
  const [customerId, setCustomerId] = useState(order.customerId);
  const [name, setName] = useState(order.customerName ?? "");
  const [phone, setPhone] = useState(order.customerPhone ?? "");
  const [address, setAddress] = useState(order.deliveryAddress ?? "");
  const [landmark, setLandmark] = useState(order.deliveryNotes ?? "");
  const [notes, setNotes] = useState(order.notes ?? "");
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string>();
  const [fields, setFields] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const dineIn = order.orderType === "dine_in";

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: typeof fields = {};
    if (guests.trim() !== "" && !/^[1-9]\d{0,2}$/.test(guests.trim())) problems.guests = "Enter a whole number from 1.";
    if (phone.trim() !== "" && !/^[6-9]\d{9}$/.test(phone.trim())) problems.customerPhone = "Enter a 10-digit mobile number.";
    setFields(problems);
    setFormError(undefined);
    if (Object.keys(problems).length > 0) return;
    if (email.trim() !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setEmailError("Enter a valid email address.");
      return;
    }
    setBusy(true);
    // A new name with a mobile number is remembered, so the guest is found next time.
    let linked = customerId;
    const mail = email.trim();
    // Also when the guest is known already and has now given an email for receipts.
    if ((!linked || mail !== "") && name.trim().length >= 2 && phone.trim() !== "") {
      linked = await saveCustomer({ name: name.trim(), phone: phone.trim(), address: order.orderType === "delivery" ? address.trim() : undefined, email: mail || undefined })
        .then((customer) => customer.id)
        .catch(() => linked);
    }
    const failed = await save(
      {
        ...(dineIn ? { guests: guests.trim() === "" ? null : Number(guests), waiterId: waiterId || null } : {}),
        customerId: linked ?? null,
        customerName: name.trim(),
        customerPhone: phone.trim(),
        ...(order.orderType === "delivery" ? { deliveryAddress: address.trim(), deliveryNotes: landmark.trim() } : {}),
        notes: notes.trim(),
      },
      dineIn && tableId !== (order.table?.id ?? "") ? tableId || null : undefined,
    );
    setBusy(false);
    if (!failed) return onClose();
    const read = readFormError(failed);
    setFields(read.fields);
    setFormError(read.message ?? read.fields.tableId);
  }

  return (
    <Dialog open onClose={onClose} title={`Order ${orderNumber(order)}`} description={CHANNEL_LABELS[order.orderType]}>
      <form onSubmit={submit} noValidate className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
        {formError && <FormAlert message={formError} />}
        {dineIn && (
          <div className="grid grid-cols-2 gap-3">
            <SelectField label="Table" value={tableId} onChange={(e) => setTableId(e.target.value)} hint={order.table && tableId !== order.table.id && tableId !== "" ? "The order moves to this table." : undefined}>
              <option value="">No table</option>
              {tables
                .filter((table) => table.status === "active" || table.id === order.table?.id)
                .map((table) => {
                  const taken = table.orders.some((o) => o.id !== order.id);
                  return (
                    <option key={table.id} value={table.id} disabled={taken && table.id !== order.table?.id}>
                      {table.name}
                      {taken ? " (occupied)" : ""}
                    </option>
                  );
                })}
            </SelectField>
            <TextField label="Guests" optional inputMode="numeric" autoComplete="off" maxLength={3} value={guests} onChange={(e) => (setGuests(e.target.value), setFields((f) => ({ ...f, guests: undefined })))} error={fields.guests} />
            <SelectField label="Waiter" className="col-span-2" value={waiterId} onChange={(e) => setWaiterId(e.target.value)} error={fields.waiterId}>
              <option value="">Nobody chosen</option>
              {(setup?.waiters ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </SelectField>
          </div>
        )}
        <TextField label="Customer's mobile number" optional={order.orderType !== "delivery"} prefix="+91" inputMode="numeric" autoComplete="off" maxLength={10} value={phone} onChange={(e) => (setPhone(e.target.value), setCustomerId(null), setFields((f) => ({ ...f, customerPhone: undefined })))} error={fields.customerPhone} />
        <CustomerSearch
          query={customerId ? "" : phone.length >= 3 ? phone : name}
          onPick={(customer) => {
            setCustomerId(customer.id);
            setName(customer.name);
            setPhone(customer.phone);
            setEmail(customer.email ?? "");
            if (customer.address && address === "") setAddress(customer.address);
          }}
        />
        <TextField label="Customer's name" optional={order.orderType !== "delivery"} autoComplete="off" maxLength={80} value={name} onChange={(e) => (setName(e.target.value), setFields((f) => ({ ...f, customerName: undefined })))} error={fields.customerName} />
        {order.orderType === "delivery" && (
          <>
            <TextField label="Delivery address" autoComplete="off" maxLength={300} value={address} onChange={(e) => (setAddress(e.target.value), setFields((f) => ({ ...f, deliveryAddress: undefined })))} error={fields.deliveryAddress} />
            <TextField label="Landmark or instructions" optional autoComplete="off" maxLength={200} value={landmark} onChange={(e) => setLandmark(e.target.value)} />
          </>
        )}
        <TextField
          label="Customer's email"
          optional
          type="email"
          inputMode="email"
          autoComplete="off"
          maxLength={254}
          value={email}
          onChange={(e) => (setEmail(e.target.value), setEmailError(undefined))}
          error={emailError}
          hint={phone.trim() === "" ? "Enter the mobile number too, so the email is kept with the customer." : "For sending the receipt by email."}
        />
        <TextField label="Note about the order" optional autoComplete="off" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} hint="For example: birthday, in a hurry." />
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ItemRow({ item, live, onQuantity, onRemove, onNote }: { item: OrderItem; live: boolean; onQuantity: (quantity: number) => void; onRemove: () => void; onNote: () => void }) {
  const choices = itemChoices(item);
  if (item.status === "cancelled") {
    return (
      <li className="px-4 py-2.5 text-sm text-muted">
        <p className="line-through">
          {item.quantity} × {item.name}
        </p>
        <p className="text-xs">Cancelled · {item.cancelReason}</p>
      </li>
    );
  }
  return (
    <li className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <FoodMark type={item.foodType} decorative className="mt-1 size-3.5" />
          <div className="min-w-0">
            <p className="text-[15px] font-medium leading-snug text-ink">{item.name}</p>
            {choices && <p className="text-xs text-muted">{choices}</p>}
            {item.note && <p className="mt-0.5 text-xs font-medium text-warning">Note: {item.note}</p>}
          </div>
        </div>
        <p className="shrink-0 text-[15px] font-semibold tabular-nums text-ink">{formatInr(item.amountPaise)}</p>
      </div>
      {live ? (
        <div className="mt-2 flex items-center justify-between gap-2 pl-5.5">
          <div className="flex items-center overflow-hidden rounded-control border border-line bg-surface">
            <button type="button" aria-label={`${item.name}: one less`} disabled={item.quantity <= 1} onClick={() => onQuantity(item.quantity - 1)} className={stepClass}>
              <Minus aria-hidden className="size-4" />
            </button>
            <span aria-label={`${item.name}: quantity ${item.quantity}`} className="min-w-9 border-x border-line px-1 text-center text-[15px] font-semibold tabular-nums leading-9 text-ink">
              {item.quantity}
            </span>
            <button type="button" aria-label={`${item.name}: one more`} disabled={item.quantity >= 999} onClick={() => onQuantity(item.quantity + 1)} className={stepClass}>
              <Plus aria-hidden className="size-4" />
            </button>
          </div>
          <div className="flex items-center gap-1">
            {!item.sent && (
              <button type="button" onClick={onNote} aria-label={`${item.name}: ${item.note ? "change note" : "add note"}`} className="flex h-9 items-center gap-1 rounded-control px-2.5 text-xs font-medium text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
                <StickyNote aria-hidden className="size-3.5" />
                Note
              </button>
            )}
            <button type="button" aria-label={`${item.name}: ${item.sent ? "cancel" : "remove"}`} onClick={onRemove} className="flex size-9 items-center justify-center rounded-control text-muted hover:bg-danger-soft hover:text-danger focus-visible:outline-2 focus-visible:outline-brand">
              <Trash2 aria-hidden className="size-4" />
            </button>
          </div>
        </div>
      ) : (
        <p className="mt-1 pl-5.5 text-xs text-muted">Qty {item.quantity}</p>
      )}
    </li>
  );
}

function OrderScreen({ orderId }: { orderId: string }) {
  const { session } = useSession();
  const router = useRouter();
  const [order, setOrderState] = useState<Order>();
  const [problem, setProblem] = useState<string>();
  const [menu, setMenu] = useState<OutletMenu>();
  const [setup, setSetup] = useState<OrderSetup>();
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [categoryId, setCategoryId] = useState<string>();
  const [search, setSearch] = useState("");
  const [asking, setAsking] = useState<Asking>();
  const [notice, setNotice] = useState<string>();
  const [pending, setPending] = useState(0);
  const [showOrder, setShowOrder] = useState(false);
  const [showStory, setShowStory] = useState(false);
  const current = useRef<Order | undefined>(undefined);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const busy = useRef(0);
  const refresh = useRef<() => void>(undefined);
  const { print, host } = usePrint();
  const [serving, setServing] = useState<string>();
  const kitchenSetup = useRef<OrderSetup | undefined>(undefined);
  const outletName = useRef("");
  useEffect(() => {
    kitchenSetup.current = setup;
    outletName.current = session.outlets.find((outlet) => outlet.id === order?.outletId)?.name ?? session.tenant.name;
  });

  // Live: the kitchen marks food ready, a cashier takes the payment, another waiter adds an item.
  useOutletEvents(
    order?.outletId,
    useCallback(
      (event: LiveEvent) => {
        if (event.topic === "hello" || event.orderId === orderId || (event.topic !== "order" && event.topic !== "kot")) refresh.current?.();
      },
      [orderId],
    ),
  );

  /** Prints a kitchen ticket on paper; a second copy says it is a duplicate. */
  const printTicket = useCallback(
    async (kotId: string) => {
      try {
        const [ticket, counted] = await Promise.all([getTicket(kotId), recordTicketPrint(kotId)]);
        print({ kind: "kot", ticket, paper: kitchenSetup.current?.kitchenPaper ?? "80mm", duplicate: counted.duplicate, outletName: outletName.current });
      } catch {
        setNotice("The kitchen ticket could not be printed. The kitchen screen still shows it.");
      }
    },
    [print],
  );

  const setOrder = useCallback((next: Order) => {
    current.current = next;
    setOrderState(next);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getOrder(orderId, controller.signal)
      .then((loaded) => {
        setOrder(loaded);
        getOutletMenu(loaded.outletId, controller.signal, loaded.orderType)
          .then(setMenu)
          .catch(() => undefined);
        getOrderSetup(loaded.outletId, controller.signal)
          .then(setSetup)
          .catch(() => undefined);
        listTables(loaded.outletId, controller.signal)
          .then(setTables)
          .catch(() => undefined);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setProblem(error instanceof ApiError && [400, 403, 404].includes(error.status) ? "This order does not exist, or it belongs to an outlet you do not work at." : "The order could not be loaded. Please reload the page.");
      });
    // The kitchen, the cashier or another waiter may change the order: keep it fresh while nothing is being typed.
    const refreshNow = () => {
      if (busy.current > 0 || document.querySelector("dialog[open]")) return;
      getOrder(orderId, controller.signal)
        .then((fresh) => busy.current === 0 && setOrder(fresh))
        .catch(() => undefined);
    };
    refresh.current = refreshNow;
    const timer = setInterval(() => document.visibilityState === "visible" && refreshNow(), REFRESH_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [orderId, setOrder]);

  /** Runs a change after the ones before it, so fast taps keep their order. Resolves to the error when it fails. */
  const run = useCallback(
    (work: (now: Order) => Promise<Order>, quiet = false): Promise<unknown> => {
      busy.current += 1;
      setPending((n) => n + 1);
      const result = chain.current.then(async () => {
        try {
          if (!current.current) return undefined;
          const before = new Set(current.current.kots.map((kot) => kot.id));
          const next = await work(current.current);
          setOrder(next);
          setNotice(undefined);
          // A ticket this change made goes to the kitchen printer, when the outlet prints them.
          if (kitchenSetup.current?.kotPrinting && next.id === current.current.id) {
            const made = next.kots.filter((kot) => !before.has(kot.id));
            if (made.length > 0) void printTicket(made[made.length - 1].id);
          }
          return undefined;
        } catch (error) {
          if (!quiet) setNotice(errorText(error));
          if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
            await getOrder(orderId)
              .then(setOrder)
              .catch(() => undefined);
          }
          return error ?? new Error("failed");
        } finally {
          busy.current -= 1;
          setPending((n) => n - 1);
        }
      });
      chain.current = result;
      return result;
    },
    [orderId, setOrder, printTicket],
  );

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of order?.items ?? []) if (item.status === "active") map.set(item.itemId, (map.get(item.itemId) ?? 0) + item.quantity);
    return map;
  }, [order]);

  if (problem) {
    return (
      <div role="alert" className="mx-auto max-w-md rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">{problem}</p>
        <Link href="/orders" className="mt-2 inline-block text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
          Back to orders
        </Link>
      </div>
    );
  }
  if (!order) return <Spinner label="Loading" />;

  const live = LIVE.includes(order.status);
  const billIssued = order.bill !== null && !["draft", "cancelled"].includes(order.bill.status);
  const editable = live && !billIssued;
  const mayOverride = can(session, "orders.override");
  const mayBill = can(session, "billing.use");
  const unsent = order.items.filter((item) => item.status === "active" && !item.sent);
  const sent = order.items.filter((item) => item.sent);
  const step = nextStep(order);

  const add = (item: OutletMenuItem, chosen?: Chosen) => run((now) => addOrderItems(now.id, [{ itemId: item.id, variantId: chosen?.variantId, modifiers: chosen?.modifiers, quantity: chosen?.quantity }]));
  function pick(item: OutletMenuItem) {
    if (!item.available) return;
    if (!editable) return setNotice(billIssued ? "The bill for this order has been issued, so nothing more can be added. Start a new order." : "This order is closed.");
    if (needsChoices(item)) setAsking({ kind: "choose", item });
    else void add(item);
  }
  function changeQuantity(item: OrderItem, quantity: number) {
    if (item.sent && quantity < item.quantity) {
      if (!mayOverride) return setNotice("Only a manager or owner can reduce an item that was sent to the kitchen.");
      return setAsking({ kind: "reduce", item, quantity });
    }
    void run((now) => updateOrderItem(now.id, item.id, { quantity }));
  }
  function remove(item: OrderItem) {
    if (!item.sent) return void run((now) => removeOrderItem(now.id, item.id));
    if (!mayOverride) return setNotice("Only a manager or owner can cancel an item that was sent to the kitchen.");
    setAsking({ kind: "cancel-item", item });
  }
  /** Makes the bill and opens it on the billing screen, where it is discounted, paid and printed. */
  async function toBill() {
    const failed = await run((now) => billOrder(now.id));
    const bill = current.current?.bill;
    if (failed || !bill) return;
    try {
      sessionStorage.setItem(`rms.pos.bill.${order!.outletId}`, bill.id);
    } catch {
      // Without storage the bill is still in the open bills of the billing screen.
    }
    router.push(bill.status === "paid" ? `/pos/bill?id=${bill.id}` : "/pos");
  }

  const allItems = menu?.categories.flatMap((c) => c.items) ?? [];
  const query = search.trim();
  const shown = query !== "" ? searchItems(allItems, query) : categoryId ? (menu?.categories.find((c) => c.id === categoryId)?.items ?? []) : allItems;
  const firstMatch = query !== "" ? shown.find((item) => item.available) : undefined;
  const chip = (on: boolean) => cn("h-10 shrink-0 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", on ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink hover:bg-canvas");
  const quiet = (work: (now: Order) => Promise<Order>) => run(work, true);
  const subtitle = [CHANNEL_LABELS[order.orderType], order.guests ? `${order.guests} guests` : "", order.waiter ? `Waiter: ${order.waiter.name}` : "", order.customerName && order.table ? order.customerName : "", order.customerPhone ?? ""].filter(Boolean).join(" · ");

  return (
    <div className="-m-4 flex flex-col lg:-m-6 lg:h-[calc(100dvh-3.5rem)] lg:flex-row">
      <section aria-label="Menu" className={cn("flex min-w-0 flex-1 flex-col lg:min-h-0", order.itemCount > 0 ? "pb-24 lg:pb-0" : "")}>
        <div className="flex items-center gap-3 border-b border-line bg-surface px-4 py-2.5 lg:px-6">
          <Link href="/orders" className="flex h-10 shrink-0 items-center gap-1.5 rounded-control border border-line bg-surface px-3.5 text-sm font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
            <ArrowLeft aria-hidden className="size-4" />
            Orders
          </Link>
          <p className="min-w-0 truncate text-sm text-muted">
            <span className="font-semibold text-ink">
              {orderNumber(order)} · {orderPlace(order)}
            </span>{" "}
            · taken {elapsed(order.createdAt) === "just now" ? "just now" : `${elapsed(order.createdAt)} ago`} by {order.createdByName}
          </p>
        </div>
        {!live ? (
          <div className="px-4 py-10 text-center lg:px-6">
            <p className="font-medium text-ink">This order is {statusLabel(order).toLowerCase()}</p>
            <p className="mt-1 text-sm text-muted">
              {order.status === "cancelled" ? `Cancelled ${order.cancelledAt ? whenText(order.cancelledAt) : ""} by ${order.cancelledByName ?? ""}. Reason: ${order.cancelReason ?? ""}` : order.mergedInto ? `Its items are on order #${order.mergedInto.number}.` : "Nothing more can be added to it."}
            </p>
            {order.mergedInto && (
              <Link href={`/orders/order?id=${order.mergedInto.id}`} className="mt-2 inline-block text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
                Open order #{order.mergedInto.number}
              </Link>
            )}
          </div>
        ) : (
          <>
            <div className="space-y-3 px-4 pt-4 lg:px-6">
              <label className="flex h-12 items-center gap-2.5 rounded-control border border-line bg-surface px-3.5 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand">
                <Search aria-hidden className="size-[18px] shrink-0 text-muted" />
                <span className="sr-only">Search items</span>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && firstMatch) {
                      e.preventDefault();
                      pick(firstMatch);
                      setSearch("");
                    }
                    if (e.key === "Escape") setSearch("");
                  }}
                  placeholder="Search by name or short code"
                  autoComplete="off"
                  className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted/70"
                />
                {search !== "" && (
                  <button type="button" aria-label="Clear search" onClick={() => setSearch("")} className="-mr-1.5 flex size-9 shrink-0 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
                    <X aria-hidden className="size-[18px]" />
                  </button>
                )}
              </label>
              {query === "" && (menu?.categories.length ?? 0) > 1 && (
                <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-wrap lg:px-0" role="group" aria-label="Categories">
                  <button type="button" aria-pressed={!categoryId} onClick={() => setCategoryId(undefined)} className={chip(!categoryId)}>
                    All
                  </button>
                  {menu?.categories.map((category) => (
                    <button key={category.id} type="button" aria-pressed={categoryId === category.id} onClick={() => setCategoryId(category.id)} className={chip(categoryId === category.id)}>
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
              {!menu ? (
                <Spinner label="Loading the menu" />
              ) : shown.length === 0 ? (
                <div className="rounded-card border border-line bg-surface p-10 text-center">
                  <p className="font-medium text-ink">{allItems.length === 0 ? "Nothing is on the menu for this kind of order" : "No items found"}</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                  {shown.map((item) => (
                    <ItemCard key={item.id} item={item} count={counts.get(item.id) ?? 0} active={item === firstMatch} onPick={() => pick(item)} />
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </section>

      <aside aria-label="Order" className={cn("border-line bg-surface lg:static lg:flex lg:w-[25rem] lg:shrink-0 lg:flex-col lg:border-l xl:w-[27rem]", showOrder || !live ? "fixed inset-0 z-40 flex flex-col lg:z-auto" : "hidden")}>
        <div className="flex h-full min-h-0 flex-col">
          <div className="space-y-2 border-b border-line p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {live ? (
                  <button type="button" onClick={() => setShowOrder(false)} aria-label="Back to the menu" className="-ml-2 flex size-9 shrink-0 items-center justify-center rounded-control text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand lg:hidden">
                    <ArrowLeft aria-hidden className="size-5" />
                  </button>
                ) : (
                  <Link href="/orders" aria-label="Back to orders" className="-ml-2 flex size-9 shrink-0 items-center justify-center rounded-control text-ink hover:bg-canvas lg:hidden">
                    <ArrowLeft aria-hidden className="size-5" />
                  </Link>
                )}
                <h2 className="truncate text-base font-semibold text-ink">
                  {orderNumber(order)} · {orderPlace(order)}
                </h2>
                {pending > 0 && <span role="status" aria-label="Saving" className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-brand border-r-transparent" />}
              </div>
              <Badge tone={STATUS_TONES[order.status]}>{statusLabel(order)}</Badge>
            </div>
            <p className="text-sm text-muted">{subtitle}</p>
            {order.deliveryAddress && (
              <p className="text-sm text-ink">
                Deliver to: {order.deliveryAddress}
                {order.deliveryNotes ? ` (${order.deliveryNotes})` : ""}
              </p>
            )}
            {order.notes && <p className="text-sm font-medium text-warning">Note: {order.notes}</p>}
            {order.source && <DeliveryDetails orderId={order.id} outletId={order.outletId} />}
            {live && (
              <div className="flex flex-wrap gap-2 pt-1">
                <Button variant="secondary" size="sm" onClick={() => setAsking({ kind: "details" })}>
                  {order.orderType === "dine_in" ? "Table and details" : "Customer and details"}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  aria-pressed={order.priority === "urgent"}
                  className={order.priority === "urgent" ? "border-danger/40 bg-danger-soft text-danger hover:bg-danger-soft" : undefined}
                  onClick={() => void run((now) => setOrderPriority(now.id, now.priority === "urgent" ? "normal" : "urgent"))}
                >
                  <Flame aria-hidden className="size-3.5" />
                  {order.priority === "urgent" ? "Urgent" : "Mark urgent"}
                </Button>
                {mayBill && !billIssued && (
                  <Button variant="secondary" size="sm" onClick={() => setAsking({ kind: "merge" })}>
                    <Merge aria-hidden className="size-3.5" />
                    Merge
                  </Button>
                )}
                {mayBill && !billIssued && order.itemCount > 1 && (
                  <Button variant="secondary" size="sm" onClick={() => setAsking({ kind: "split" })}>
                    <Split aria-hidden className="size-3.5" />
                    Split
                  </Button>
                )}
              </div>
            )}
          </div>

          {order.items.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-canvas text-muted ring-1 ring-line">
                <ShoppingBag aria-hidden className="size-5" />
              </span>
              <p className="mt-3 font-medium text-ink">Nothing ordered yet</p>
              <p className="mt-1 text-sm text-muted">Tap an item on the menu to add it.</p>
              {live && (
                <button type="button" onClick={() => void run((now) => cancelOrder(now.id, "Empty order")).then((failed) => !failed && router.push("/orders"))} className="mt-4 rounded text-sm font-medium text-danger underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                  Discard this order
                </button>
              )}
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {unsent.length > 0 && (
                <section aria-label="Not sent yet">
                  <h3 className="flex items-center justify-between bg-danger-soft/60 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-danger">
                    Not sent to the kitchen yet
                    <span>{unsent.reduce((n, item) => n + item.quantity, 0)}</span>
                  </h3>
                  <ul className="divide-y divide-line">
                    {unsent.map((item) => (
                      <ItemRow key={item.id} item={item} live={editable} onQuantity={(q) => changeQuantity(item, q)} onRemove={() => remove(item)} onNote={() => setAsking({ kind: "note", item })} />
                    ))}
                  </ul>
                </section>
              )}
              {sent.length > 0 && (
                <section aria-label="Sent to the kitchen">
                  <h3 className="flex items-center justify-between bg-canvas px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted">
                    In the kitchen
                    <span>
                      {order.kots.filter((kot) => kot.kind === "new").length} {order.kots.filter((kot) => kot.kind === "new").length === 1 ? "ticket" : "tickets"}
                    </span>
                  </h3>
                  <ul className="divide-y divide-line">
                    {sent.map((item) => (
                      <ItemRow key={item.id} item={item} live={editable} onQuantity={(q) => changeQuantity(item, q)} onRemove={() => remove(item)} onNote={() => undefined} />
                    ))}
                  </ul>
                  <ul aria-label="Kitchen tickets" className="divide-y divide-line border-t border-line bg-canvas/40">
                    {order.kots
                      .filter((kot) => kot.kind === "new")
                      .map((kot) => {
                        const ready = kot.items.filter((item) => item.status === "ready");
                        const word = servedWord(order.orderType);
                        return (
                          <li key={kot.id} className="px-4 py-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <p className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink">
                                KOT #{kot.dayNumber}
                                <Badge tone={KOT_STATUS_TONES[kot.status]}>{kot.status === "served" ? word : KOT_STATUS_LABELS[kot.status]}</Badge>
                              </p>
                              <button type="button" onClick={() => void printTicket(kot.id)} aria-label={`Print kitchen ticket ${kot.dayNumber}`} title={kot.printCount > 0 ? "Print a duplicate" : "Print"} className="flex size-9 shrink-0 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
                                <Printer aria-hidden className="size-4" />
                              </button>
                            </div>
                            <p className="mt-0.5 text-xs text-muted">
                              {kot.items
                                .filter((item) => item.status !== "cancelled")
                                .map((item) => `${item.quantity - item.cancelledQuantity} × ${item.name}${kot.status === "preparing" || (kot.status === "ready" && item.status === "served") ? ` (${(item.status === "served" ? word : KOT_STATUS_LABELS[item.status]).toLowerCase()})` : ""}`)
                                .join(", ")}
                            </p>
                            {ready.length > 0 && live && (
                              <Button
                                size="sm"
                                className="mt-2 w-full bg-success hover:bg-success hover:opacity-90"
                                loading={serving === kot.id}
                                onClick={() => {
                                  setServing(kot.id);
                                  void ticketAction(kot.id, "serve")
                                    .catch((error) => setNotice(errorText(error)))
                                    .then(() => getOrder(orderId))
                                    .then(setOrder)
                                    .catch(() => undefined)
                                    .finally(() => setServing(undefined));
                                }}
                              >
                                Ready · mark {ready.reduce((n, item) => n + item.quantity - item.cancelledQuantity, 0)} {word.toLowerCase()}
                              </Button>
                            )}
                          </li>
                        );
                      })}
                  </ul>
                </section>
              )}
              <div className="border-t border-line px-4 py-3">
                <button type="button" aria-expanded={showStory} onClick={() => setShowStory((v) => !v)} className="rounded text-sm font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                  {showStory ? "Hide what happened" : `What happened (${order.events.length})`}
                </button>
                {showStory && (
                  <ol aria-label="What happened" className="mt-3 space-y-3">
                    {order.events.map((event, index) => {
                      const text = eventText(event);
                      return (
                        <li key={index} className="text-sm">
                          <p className="font-medium text-ink">{text.title}</p>
                          {text.detail && <p className="break-words text-muted">{text.detail}</p>}
                          <p className="text-xs text-muted">
                            {whenText(event.at)} · {event.byName}
                          </p>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            </div>
          )}

          {order.items.length > 0 && (
            <div className="border-t border-line bg-canvas/50 p-4">
              <dl aria-label="Order amounts" className="space-y-1.5 text-sm">
                <div className="flex justify-between text-ink">
                  <dt>
                    Subtotal · {order.itemCount} {order.itemCount === 1 ? "item" : "items"}
                  </dt>
                  <dd className="tabular-nums">{formatInr(order.amounts.grossPaise)}</dd>
                </div>
                {order.amounts.serviceChargePaise > 0 && (
                  <div className="flex justify-between text-muted">
                    <dt>Service charge</dt>
                    <dd className="tabular-nums">{formatInr(order.amounts.serviceChargePaise)}</dd>
                  </div>
                )}
                {order.amounts.chargePaise > 0 && (
                  <div className="flex justify-between text-muted">
                    <dt>{order.orderType === "delivery" ? "Delivery charge" : "Packaging charge"}</dt>
                    <dd className="tabular-nums">{formatInr(order.amounts.chargePaise)}</dd>
                  </div>
                )}
                {order.amounts.taxPaise > 0 && (
                  <div className="flex justify-between text-muted">
                    <dt>GST</dt>
                    <dd className="tabular-nums">{formatInr(order.amounts.taxPaise)}</dd>
                  </div>
                )}
              </dl>
              <div className="mt-2 flex items-baseline justify-between border-t border-line pt-2">
                <span className="text-base font-semibold text-ink">{order.bill && order.bill.status !== "cancelled" ? "Bill" : "Total"}</span>
                <span aria-label={`Total ${formatInr(order.bill && order.bill.status !== "cancelled" ? order.bill.totalPaise : order.amounts.totalPaise)}`} className="text-2xl font-bold tabular-nums tracking-tight text-ink">
                  {formatInr(order.bill && order.bill.status !== "cancelled" ? order.bill.totalPaise : order.amounts.totalPaise)}
                </span>
              </div>
              {billIssued && <p className="mt-1 text-right text-sm text-muted">{order.bill?.status === "paid" ? "Paid" : `Bill ${order.bill?.invoiceNumber ?? ""} · ${formatInr(order.bill?.duePaise ?? 0)} to pay`}</p>}
              {live && (
                <div className="mt-3 space-y-2">
                  {unsent.length > 0 && editable && (
                    <Button size="lg" className="h-12 w-full text-base" onClick={() => void run((now) => sendOrder(now.id))}>
                      <ChefHat aria-hidden className="size-5" />
                      Send to kitchen · {unsent.reduce((n, item) => n + item.quantity, 0)}
                    </Button>
                  )}
                  {unsent.length === 0 && step && (
                    <Button size="lg" className="h-12 w-full text-base" onClick={() => void run((now) => setOrderStatus(now.id, step.status))}>
                      {step.label}
                    </Button>
                  )}
                  {order.source && <p className="text-center text-sm text-muted">Paid on {order.source.name}. No bill is made here.</p>}
                  {!order.source && mayBill && unsent.length === 0 && sent.some((item) => item.status === "active") && order.bill?.status !== "paid" && (
                    <Button variant={step ? "secondary" : "primary"} size="lg" className="w-full" onClick={() => void toBill()}>
                      <Banknote aria-hidden className="size-4" />
                      {billIssued ? `Take payment · ${formatInr(order.bill?.duePaise ?? 0)}` : order.bill?.status === "draft" ? "Open the bill" : "Make the bill"}
                    </Button>
                  )}
                  {!order.source && !mayBill && unsent.length === 0 && !step && order.status !== "open" && <p className="text-center text-sm text-muted">{order.bill?.status === "paid" ? "Paid." : "The cashier makes the bill and takes the payment."}</p>}
                  {!billIssued && (
                    <Button variant="secondary" className="w-full text-danger hover:bg-danger-soft" onClick={() => setAsking({ kind: "cancel" })}>
                      <Ban aria-hidden className="size-4" />
                      Cancel order
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      {live && order.itemCount > 0 && !showOrder && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface p-3 shadow-[0_-4px_16px_rgba(22,25,29,0.08)] lg:hidden">
          <button type="button" onClick={() => setShowOrder(true)} className="flex h-13 w-full items-center justify-between gap-3 rounded-control bg-brand px-4 text-on-brand hover:bg-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
            <span className="flex items-center gap-2 text-[15px] font-semibold">
              <ShoppingBag aria-hidden className="size-5" />
              View order · {order.itemCount} {order.itemCount === 1 ? "item" : "items"}
              {unsent.length > 0 ? ` · ${unsent.reduce((n, item) => n + item.quantity, 0)} to send` : ""}
            </span>
            <span className="text-lg font-bold tabular-nums">{formatInr(order.amounts.totalPaise, { trim: true })}</span>
          </button>
        </div>
      )}

      {host}
      {asking?.kind === "choose" && (
        <ItemChooser
          item={asking.item}
          onClose={() => setAsking(undefined)}
          onAdd={(chosen) => {
            void add(asking.item, chosen);
            setAsking(undefined);
          }}
        />
      )}
      {asking?.kind === "note" && <NoteDialog item={asking.item} onClose={() => setAsking(undefined)} save={(note) => quiet((now) => updateOrderItem(now.id, asking.item.id, { note }))} />}
      {asking?.kind === "cancel-item" && (
        <ReasonDialog
          title={`Cancel ${asking.item.quantity} × ${asking.item.name}?`}
          description="It was already sent to the kitchen. The kitchen is told to stop, and the item stays on the order as cancelled with your reason. It is not charged."
          reasons={ITEM_REASONS}
          confirm="Cancel item"
          danger
          onClose={() => setAsking(undefined)}
          save={(reason) => quiet((now) => removeOrderItem(now.id, asking.item.id, reason))}
        />
      )}
      {asking?.kind === "reduce" && (
        <ReasonDialog
          title={`Reduce ${asking.item.name} from ${asking.item.quantity} to ${asking.quantity}?`}
          description="It was already sent to the kitchen. The kitchen is told about the change, with your reason."
          reasons={ITEM_REASONS}
          confirm="Reduce quantity"
          danger
          onClose={() => setAsking(undefined)}
          save={(reason) => quiet((now) => updateOrderItem(now.id, asking.item.id, { quantity: asking.quantity, reason }))}
        />
      )}
      {asking?.kind === "cancel" && (
        <ReasonDialog
          title={`Cancel order ${orderNumber(order)}?`}
          description={sent.some((item) => item.status === "active") ? "The kitchen is told to stop. The order is kept as cancelled, with your reason. This cannot be undone." : "The order is kept as cancelled, with your reason. This cannot be undone."}
          reasons={CANCEL_REASONS}
          confirm="Cancel order"
          danger
          onClose={() => setAsking(undefined)}
          save={(reason) => quiet((now) => cancelOrder(now.id, reason))}
        />
      )}
      {asking?.kind === "merge" && <MergeDialog order={order} onClose={() => setAsking(undefined)} merge={(sourceIds) => quiet((now) => mergeOrders(now.id, sourceIds))} />}
      {asking?.kind === "split" && (
        <SplitDialog
          order={order}
          onClose={() => setAsking(undefined)}
          split={async (items) => {
            try {
              const created = await splitOrder(order.id, items);
              // Straight to the new order, which is the one to bill separately.
              router.push(`/orders/order?id=${created.id}`);
              setTimeout(() => window.dispatchEvent(new Event(ORDER_CHANGED)), 50);
              return undefined;
            } catch (error) {
              return error;
            }
          }}
        />
      )}
      {asking?.kind === "details" && (
        <DetailsDialog
          order={order}
          setup={setup}
          tables={tables}
          onClose={() => setAsking(undefined)}
          save={(input, tableId) =>
            quiet(async (now) => {
              let next = await updateOrder(now.id, input);
              // Moving between tables is its own step: the new one must be free.
              if (tableId !== undefined) next = tableId === null || !now.table ? await updateOrder(now.id, { tableId }) : await transferOrder(now.id, tableId);
              void listTables(now.outletId)
                .then(setTables)
                .catch(() => undefined);
              return next;
            })
          }
        />
      )}
    </div>
  );
}

function OrderFromAddress() {
  // The id is read from the address in the browser: the page itself is the same for every order.
  const [orderId, setOrderId] = useState<string | null>();
  useEffect(() => {
    const read = () => setOrderId(new URLSearchParams(window.location.search).get("id"));
    const timer = setTimeout(read, 0);
    // The same page shows another order when the address changes (after a split, or with Back).
    window.addEventListener("popstate", read);
    window.addEventListener(ORDER_CHANGED, read);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("popstate", read);
      window.removeEventListener(ORDER_CHANGED, read);
    };
  }, []);
  if (orderId === undefined) return <Spinner label="Loading" />;
  if (orderId === null) {
    return (
      <div role="alert" className="mx-auto max-w-md rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">No order was chosen</p>
        <Link href="/orders" className="mt-2 inline-block text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
          Back to orders
        </Link>
      </div>
    );
  }
  return <OrderScreen key={orderId} orderId={orderId} />;
}

export function OrderPage() {
  return (
    <RequirePermission permission="orders.manage">
      <OrderFromAddress />
    </RequirePermission>
  );
}
