"use client";

import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { type Bill, type CustomerInput, type Discount, type DiscountInput, type DiscountType, discountValueText, parseDiscountValue, rateText } from "@/lib/bills";
import { cn } from "@/lib/cn";
import { formatInr } from "@/lib/money";

/** Runs a change on the bill; resolves to the error when it fails. */
export type Attempt = (work: () => Promise<Bill>) => Promise<unknown>;

const chipClass = (on: boolean) =>
  cn("h-9 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", on ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink");

function ReasonChips({ reasons, value, onPick }: { reasons: string[]; value: string; onPick: (reason: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2" aria-label="Common reasons">
      {reasons.map((reason) => (
        <button key={reason} type="button" aria-pressed={value === reason} onClick={() => onPick(reason)} className={chipClass(value === reason)}>
          {reason}
        </button>
      ))}
    </div>
  );
}

const DISCOUNT_REASONS = ["Regular guest", "Offer", "Complaint", "Staff meal"];

/** A discount on one item or on the whole bill: a percentage or an amount, always with a reason. */
export function DiscountDialog({
  title,
  /** The amount the discount is taken from, to preview it. */
  ofPaise,
  current,
  limitBps,
  onClose,
  save,
}: {
  title: string;
  ofPaise: number;
  current: Discount | null;
  limitBps: number | null;
  onClose: () => void;
  save: (discount: DiscountInput | null) => Promise<unknown>;
}) {
  const [type, setType] = useState<DiscountType>(current?.type ?? "percent");
  const [text, setText] = useState(current ? discountValueText(current.value) : "");
  const [reason, setReason] = useState(current?.reason ?? "");
  const [errors, setErrors] = useState<{ value?: string; reason?: string; form?: string }>({});
  const [busy, setBusy] = useState<"save" | "remove">();

  const pickReason = (next: string) => {
    setReason(next);
    setErrors((now) => ({ ...now, reason: undefined }));
  };
  const value = parseDiscountValue(type, text);
  const off = value === undefined ? undefined : type === "percent" ? Math.floor((ofPaise * value + 5000) / 10000) : value;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: typeof errors = {};
    if (value === undefined) problems.value = type === "percent" ? "Enter a percentage from 0.01 to 100." : "Enter an amount in rupees.";
    else if (off !== undefined && off > ofPaise) problems.value = `Enter ${formatInr(ofPaise, { trim: true })} or less.`;
    if (reason.trim().length < 3) problems.reason = "Enter a reason.";
    setErrors(problems);
    if (Object.keys(problems).length > 0 || value === undefined) return;
    setBusy("save");
    const error = await save({ type, value, reason: reason.trim() });
    setBusy(undefined);
    if (!error) return onClose();
    const read = readFormError(error);
    setErrors({ value: read.fields.value ?? read.fields["discount.value"], reason: read.fields.reason ?? read.fields["discount.reason"], form: read.message });
  }

  async function remove() {
    setBusy("remove");
    const error = await save(null);
    setBusy(undefined);
    if (!error) return onClose();
    setErrors({ form: readFormError(error).message ?? "Something went wrong. Please try again." });
  }

  return (
    <Dialog open onClose={onClose} title={title} description={`On ${formatInr(ofPaise, { trim: true })}, before GST.`}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {errors.form && <FormAlert message={errors.form} />}
        <div role="radiogroup" aria-label="Kind of discount" className="grid grid-cols-2 gap-1 rounded-control bg-canvas p-1">
          {(["percent", "amount"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={type === kind}
              onClick={() => {
                setType(kind);
                setText("");
                setErrors({});
              }}
              className={cn("h-9 rounded-[0.4rem] text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand", type === kind ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
            >
              {kind === "percent" ? "Percent (%)" : "Amount (₹)"}
            </button>
          ))}
        </div>
        <TextField
          label={type === "percent" ? "Percent off" : "Amount off"}
          prefix={type === "amount" ? "₹" : undefined}
          trailing={type === "percent" ? <span className="pr-3 text-sm text-muted">%</span> : undefined}
          inputMode="decimal"
          autoFocus
          autoComplete="off"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setErrors((now) => ({ ...now, value: undefined, form: undefined }));
          }}
          error={errors.value}
          hint={off !== undefined && off <= ofPaise ? `Takes ${formatInr(off)} off.` : limitBps !== null ? `You can give up to ${rateText(limitBps)} of a bill. More needs a manager or owner.` : undefined}
        />
        <div className="space-y-2">
          <TextField label="Reason" value={reason} maxLength={200} onChange={(e) => pickReason(e.target.value)} error={errors.reason} />
          <ReasonChips reasons={DISCOUNT_REASONS} value={reason} onPick={pickReason} />
        </div>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-between">
          {current ? (
            <Button variant="ghost" className="text-danger hover:text-danger" loading={busy === "remove"} disabled={busy === "save"} onClick={() => void remove()}>
              Remove discount
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" size="lg" loading={busy === "save"} disabled={busy === "remove"}>
            Apply discount
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Asks why, before something that is recorded: cancelling a bill, voiding an item, taking the service charge off. */
export function ReasonDialog({
  title,
  description,
  reasons,
  confirm,
  danger,
  onClose,
  save,
}: {
  title: string;
  description: string;
  reasons: string[];
  confirm: string;
  danger?: boolean;
  onClose: () => void;
  save: (reason: string) => Promise<unknown>;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const pickReason = (next: string) => {
    setReason(next);
    setError(undefined);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(undefined);
    if (reason.trim().length < 3) return setError("Enter a reason.");
    setError(undefined);
    setBusy(true);
    const failed = await save(reason.trim());
    setBusy(false);
    if (!failed) return onClose();
    const read = readFormError(failed);
    setError(read.fields.reason);
    setFormError(read.message ?? (read.fields.reason ? undefined : Object.values(read.fields)[0]));
  }

  return (
    <Dialog open onClose={onClose} title={title} description={description}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <FormAlert message={formError} />}
        <div className="space-y-2">
          <TextField label="Reason" autoFocus value={reason} maxLength={200} onChange={(e) => pickReason(e.target.value)} error={error} />
          <ReasonChips reasons={reasons} value={reason} onPick={pickReason} />
        </div>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" loading={busy} className={danger ? "bg-danger hover:bg-danger/90" : undefined}>
            {confirm}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Who the bill is for. All of it is optional; a GSTIN is needed only for a business customer. */
export function CustomerDialog({ bill, onClose, save }: { bill: Pick<Bill, "customerName" | "customerPhone" | "customerGstin" | "notes">; onClose: () => void; save: (input: CustomerInput) => Promise<unknown> }) {
  const [form, setForm] = useState<CustomerInput>({ customerName: bill.customerName ?? "", customerPhone: bill.customerPhone ?? "", customerGstin: bill.customerGstin ?? "", notes: bill.notes ?? "" });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const change = (key: keyof CustomerInput, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFields((now) => ({ ...now, [key]: "" }));
  };
  const set = (key: keyof CustomerInput) => (event: { target: { value: string } }) => change(key, event.target.value);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const failed = await save(form);
    setBusy(false);
    if (!failed) return onClose();
    const read = readFormError(failed);
    setFields(read.fields);
    setFormError(read.message);
  }

  return (
    <Dialog open onClose={onClose} title="Customer" description="Printed on the bill. Leave blank for a walk-in guest.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <FormAlert message={formError} />}
        <TextField label="Name" optional autoFocus autoComplete="off" maxLength={80} value={form.customerName} onChange={set("customerName")} error={fields.customerName || undefined} />
        <TextField label="Mobile number" optional prefix="+91" inputMode="numeric" autoComplete="off" maxLength={10} value={form.customerPhone} onChange={set("customerPhone")} error={fields.customerPhone || undefined} />
        <TextField label="GSTIN" optional autoComplete="off" maxLength={15} value={form.customerGstin} onChange={(e) => change("customerGstin", e.target.value.toUpperCase())} error={fields.customerGstin || undefined} hint="Only for a business that wants a GST bill in its name." />
        <TextField label="Note" optional autoComplete="off" maxLength={200} value={form.notes} onChange={set("notes")} error={fields.notes || undefined} hint="For example: less spicy, birthday." />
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
