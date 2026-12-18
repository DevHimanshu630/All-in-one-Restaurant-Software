"use client";

import { ArrowLeft, Banknote, Minus, Percent, Plus, Printer, ReceiptText, Trash2, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { FoodMark } from "@/components/menu/food-mark";
import { Button } from "@/components/ui/button";
import { type Bill, type BillLine, discountText, lineChoices, paymentText, rateText, STATUS_LABELS, unitsOn } from "@/lib/bills";
import { cn } from "@/lib/cn";
import type { Channel } from "@/lib/menu";
import { formatInr } from "@/lib/money";
import { CHANNEL_LABELS } from "@/lib/outlet-menu";

export interface BillPanelProps {
  bill: Bill | undefined;
  /** The order type of the bill, or the one a new bill will start with. */
  orderType: Channel;
  orderTypes: Channel[];
  /** The table typed for a bill that is not started yet. */
  draftTable: string;
  busy: boolean;
  onOrderType: (orderType: Channel) => void;
  onTable: (table: string) => void;
  onQuantity: (line: BillLine, quantity: number) => void;
  onRemove: (line: BillLine) => void;
  onLineDiscount: (line: BillLine) => void;
  onBillDiscount: () => void;
  onServiceCharge: (apply: boolean) => void;
  onCustomer: () => void;
  onCancel: () => void;
  onPay: () => void;
  /** Prints the bill for the guest to check. A draft is issued first. */
  onPrint: () => void;
  /** Phones show the bill over the menu; this goes back to the menu. */
  onBack: () => void;
}

/** The quantity of a line, typed directly. Saved on Enter or when the person leaves the field. */
function QuantityField({ line, onCommit }: { line: BillLine; onCommit: (quantity: number) => void }) {
  const [text, setText] = useState<string>();
  const commit = () => {
    if (text === undefined) return;
    const clean = text.trim();
    setText(undefined);
    if (clean === String(line.quantity)) return;
    // Anything that is not a whole number is passed on as it is, so the screen can say why it was refused.
    onCommit(/^\d+$/.test(clean) ? Number(clean) : Number.NaN);
  };
  return (
    <input
      aria-label={`${line.name}: quantity`}
      inputMode="numeric"
      autoComplete="off"
      maxLength={3}
      value={text ?? String(line.quantity)}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setText(undefined);
      }}
      className="h-9 w-11 border-x border-line bg-transparent text-center text-[15px] font-semibold tabular-nums text-ink outline-none focus:bg-brand-soft"
    />
  );
}

/** A table number or name, saved when the person leaves the field. */
function TableField({ initial, onCommit }: { initial: string; onCommit: (value: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-control border border-line bg-surface px-3 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand">
      <span className="shrink-0 text-sm text-muted">Table</span>
      <input
        value={value}
        maxLength={20}
        autoComplete="off"
        placeholder="No."
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => value.trim() !== initial && onCommit(value.trim())}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="h-full min-w-0 flex-1 bg-transparent text-[15px] font-medium text-ink outline-none placeholder:font-normal placeholder:text-muted/70"
      />
    </label>
  );
}

function Row({ label, value, strong, muted, children }: { label: string; value: string; strong?: boolean; muted?: boolean; children?: React.ReactNode }) {
  return (
    <div className={cn("flex items-center justify-between gap-3", strong ? "text-ink" : muted ? "text-muted" : "text-ink")}>
      <dt className="flex min-w-0 items-center gap-2">
        <span className="truncate">{label}</span>
        {children}
      </dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  );
}

const linkClass = "rounded text-xs font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand";
const stepClass = "flex size-9 items-center justify-center text-ink hover:bg-canvas disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-brand";

export function BillPanel(props: BillPanelProps) {
  const { bill, orderType, orderTypes, busy } = props;
  const lines = bill?.lines ?? [];
  const hasLines = lines.length > 0;
  const amounts = bill?.amounts;
  const units = bill ? unitsOn(bill) : 0;
  const included = bill?.pricesIncludeTax ? " (included)" : "";
  /** Once issued, a bill can only be paid: nothing on it changes. */
  const issued = bill !== undefined && bill.status !== "draft";
  /** The items of a bill made from an order are changed on the order. */
  const fromOrder = bill?.order ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 border-b border-line p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1">
            <button type="button" onClick={props.onBack} aria-label="Back to the menu" className="-ml-2 flex size-9 shrink-0 items-center justify-center rounded-control text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand lg:hidden">
              <ArrowLeft aria-hidden className="size-5" />
            </button>
            <h2 className="truncate text-base font-semibold text-ink">{issued ? `Bill no. ${bill.invoiceNumber}` : bill ? "Current bill" : "New bill"}</h2>
            {issued && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", bill.status === "partially_paid" ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger")}>{STATUS_LABELS[bill.status]}</span>}
            {busy && <span role="status" aria-label="Saving" className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-brand border-r-transparent" />}
          </div>
          <button type="button" onClick={props.onCustomer} disabled={issued} className="flex h-9 min-w-0 items-center disabled:opacity-70 gap-1.5 rounded-control border border-line px-2.5 text-sm font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
            <UserRound aria-hidden className="size-4 shrink-0 text-muted" />
            <span className="truncate">{bill?.customerName ?? bill?.customerPhone ?? "Add customer"}</span>
          </button>
        </div>
        {issued ? (
          <p className="text-sm text-muted">
            {CHANNEL_LABELS[orderType]}
            {bill.tableLabel ? ` · Table ${bill.tableLabel}` : ""} · It has been issued, so its items cannot be changed.
          </p>
        ) : (
        <div className="flex items-center gap-2">
          {orderTypes.length > 1 && (
            <div role="radiogroup" aria-label="Order type" className="flex shrink-0 gap-1 rounded-control bg-canvas p-1" title={hasLines ? "Take the items off to change the order type: each has its own menu and prices." : undefined}>
              {orderTypes.map((type) => (
                <button
                  key={type}
                  type="button"
                  role="radio"
                  aria-checked={orderType === type}
                  disabled={hasLines && orderType !== type}
                  onClick={() => orderType !== type && props.onOrderType(type)}
                  className={cn("h-8 rounded-[0.4rem] px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-45", orderType === type ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
                >
                  {CHANNEL_LABELS[type]}
                </button>
              ))}
            </div>
          )}
          {orderType === "dine_in" ? <TableField key={bill?.id ?? "new"} initial={bill ? (bill.tableLabel ?? "") : props.draftTable} onCommit={props.onTable} /> : orderTypes.length === 1 && <p className="text-sm font-medium text-ink">{CHANNEL_LABELS[orderType]}</p>}
        </div>
        )}
      </div>

      {fromOrder && (
        <p className="border-b border-line bg-canvas/60 px-4 py-2 text-sm text-muted">
          Bill of{" "}
          <Link href={`/orders/order?id=${fromOrder.id}`} className="font-medium text-brand-strong underline-offset-2 hover:underline">
            order #{fromOrder.number}
          </Link>
          . Items are changed on the order.
        </p>
      )}
      {!hasLines ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-canvas text-muted ring-1 ring-line">
            <ReceiptText aria-hidden className="size-5" />
          </span>
          <p className="mt-3 font-medium text-ink">No items yet</p>
          <p className="mt-1 text-sm text-muted">Tap an item on the menu to add it to this bill.</p>
          {bill && (
            <button type="button" onClick={props.onCancel} className={cn(linkClass, "mt-4 text-sm text-danger")}>
              Discard this bill
            </button>
          )}
        </div>
      ) : (
        <ul aria-label="Items on the bill" className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
          {lines.map((line) => {
            const choices = lineChoices(line);
            if (line.status === "void") {
              return (
                <li key={line.id} className="px-4 py-2.5 text-sm text-muted">
                  <p className="line-through">
                    {line.quantity} × {line.name}
                  </p>
                  <p className="text-xs">Void · {line.voidReason}</p>
                </li>
              );
            }
            return (
              <li key={line.id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2">
                    <FoodMark type={line.foodType} decorative className="mt-1 size-3.5" />
                    <div className="min-w-0">
                      <p className="text-[15px] font-medium leading-snug text-ink">{line.name}</p>
                      {choices && <p className="text-xs text-muted">{choices}</p>}
                      <p className="mt-0.5 text-xs text-muted">{formatInr(line.unitPricePaise, { trim: true })} each</p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <p className="text-[15px] font-semibold text-ink">{formatInr(line.grossPaise - line.itemDiscountPaise)}</p>
                    {line.itemDiscountPaise > 0 && <p className="text-xs text-muted line-through">{formatInr(line.grossPaise)}</p>}
                  </div>
                </div>
                {fromOrder && !issued ? (
                  <div className="mt-1.5 flex items-center justify-between gap-2 pl-5.5">
                    <p className="text-xs text-muted">Qty {line.quantity}</p>
                    <button
                      type="button"
                      onClick={() => props.onLineDiscount(line)}
                      aria-label={line.discount ? `${line.name}: change discount, ${discountText(line.discount)}` : `${line.name}: add discount`}
                      className={cn("flex h-9 items-center gap-1 rounded-control px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand", line.discount ? "bg-success-soft text-success" : "text-muted hover:bg-canvas hover:text-ink")}
                    >
                      <Percent aria-hidden className="size-3.5" />
                      {line.discount ? discountText(line.discount) : "Discount"}
                    </button>
                  </div>
                ) : issued ? (
                  <p className="mt-1 pl-5.5 text-xs text-muted">
                    Qty {line.quantity}
                    {line.discount ? ` · ${discountText(line.discount)}` : ""}
                  </p>
                ) : (
                <div className="mt-2 flex items-center justify-between gap-2 pl-5.5">
                  <div className="flex items-center overflow-hidden rounded-control border border-line bg-surface">
                    {line.quantity > 1 ? (
                      <button type="button" aria-label={`${line.name}: one less`} onClick={() => props.onQuantity(line, line.quantity - 1)} className={stepClass}>
                        <Minus aria-hidden className="size-4" />
                      </button>
                    ) : (
                      <button type="button" aria-label={`${line.name}: remove`} onClick={() => props.onRemove(line)} className={cn(stepClass, "text-danger")}>
                        <Trash2 aria-hidden className="size-4" />
                      </button>
                    )}
                    <QuantityField line={line} onCommit={(quantity) => props.onQuantity(line, quantity)} />
                    <button type="button" aria-label={`${line.name}: one more`} disabled={line.quantity >= 999} onClick={() => props.onQuantity(line, line.quantity + 1)} className={stepClass}>
                      <Plus aria-hidden className="size-4" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => props.onLineDiscount(line)}
                      aria-label={line.discount ? `${line.name}: change discount, ${discountText(line.discount)}` : `${line.name}: add discount`}
                      className={cn("flex h-9 items-center gap-1 rounded-control px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand", line.discount ? "bg-success-soft text-success" : "text-muted hover:bg-canvas hover:text-ink")}
                    >
                      <Percent aria-hidden className="size-3.5" />
                      {line.discount ? discountText(line.discount) : "Discount"}
                    </button>
                    {line.quantity > 1 && (
                      <button type="button" aria-label={`${line.name}: remove`} onClick={() => props.onRemove(line)} className="flex size-9 items-center justify-center rounded-control text-muted hover:bg-danger-soft hover:text-danger focus-visible:outline-2 focus-visible:outline-brand">
                        <Trash2 aria-hidden className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {bill && amounts && hasLines && (
        <div className="border-t border-line bg-canvas/50 p-4">
          <dl aria-label="Bill amounts" className="space-y-1.5 text-sm">
            <Row label={`Subtotal · ${units} ${units === 1 ? "item" : "items"}`} value={formatInr(amounts.grossPaise)} />
            {amounts.itemDiscountPaise > 0 && <Row label="Item discounts" value={`- ${formatInr(amounts.itemDiscountPaise)}`} />}
            {bill.discount && (
              <Row label={`Bill discount (${discountText(bill.discount).replace(" off", "")})`} value={`- ${formatInr(amounts.billDiscountPaise)}`}>
                {!issued && (
                  <button type="button" onClick={props.onBillDiscount} className={linkClass}>
                    Change
                  </button>
                )}
              </Row>
            )}
            {bill.serviceCharge.rateBps > 0 &&
              (bill.serviceCharge.removed ? (
                <Row muted label="Service charge removed" value={formatInr(0)}>
                  {!issued && (
                    <button type="button" onClick={() => props.onServiceCharge(true)} className={linkClass}>
                      Add back
                    </button>
                  )}
                </Row>
              ) : (
                <Row label={`Service charge (${rateText(bill.serviceCharge.rateBps)})`} value={formatInr(amounts.serviceChargePaise)}>
                  {!issued && (
                    <button type="button" onClick={() => props.onServiceCharge(false)} className={linkClass}>
                      Remove
                    </button>
                  )}
                </Row>
              ))}
            {bill.charge && <Row label={bill.charge.label} value={formatInr(bill.charge.amountPaise)} />}
            {bill.chargeTax &&
              bill.taxGroups
                .filter((group) => group.rateBps > 0)
                .flatMap((group) => [
                  <Row key={`c${group.rateBps}`} muted label={`CGST ${rateText(group.rateBps / 2)}${included}`} value={formatInr(group.cgstPaise)} />,
                  <Row key={`s${group.rateBps}`} muted label={`SGST ${rateText(group.rateBps / 2)}${included}`} value={formatInr(group.sgstPaise)} />,
                ])}
            {amounts.roundOffPaise !== 0 && <Row muted label="Round off" value={`${amounts.roundOffPaise > 0 ? "+ " : "- "}${formatInr(Math.abs(amounts.roundOffPaise))}`} />}
          </dl>
          <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3">
            <span className="text-base font-semibold text-ink">Total</span>
            <span aria-label={`Total ${formatInr(amounts.totalPaise)}`} className="text-2xl font-bold tabular-nums tracking-tight text-ink">
              {formatInr(amounts.totalPaise)}
            </span>
          </div>
          {bill.payments.length > 0 && (
            <dl aria-label="Payments received" className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm">
              {bill.payments.map((payment) => (
                <Row key={payment.id} muted label={`Paid · ${paymentText(payment)}`} value={`- ${formatInr(payment.amountPaise)}`} />
              ))}
              <div className="flex items-baseline justify-between pt-1 text-ink">
                <dt className="font-semibold">Still to pay</dt>
                <dd className="text-lg font-bold tabular-nums">{formatInr(amounts.duePaise)}</dd>
              </div>
            </dl>
          )}
          <Button size="lg" className="mt-3 h-12 w-full text-base" onClick={props.onPay}>
            <Banknote aria-hidden className="size-5" />
            {amounts.duePaise === 0 ? "Close bill · nothing to pay" : `Take payment · ${formatInr(amounts.duePaise)}`}
          </Button>
          <Button variant="secondary" className="mt-2 w-full" onClick={props.onPrint}>
            <Printer aria-hidden className="size-4" />
            Print bill
          </Button>
          {!issued && (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={props.onBillDiscount}>
              <Percent aria-hidden className="size-4" />
              {bill.discount ? "Change discount" : "Bill discount"}
            </Button>
            <Button variant="secondary" className="text-danger hover:bg-danger-soft" onClick={props.onCancel}>
              <X aria-hidden className="size-4" />
              Cancel bill
            </Button>
          </div>
          )}
        </div>
      )}
    </div>
  );
}
