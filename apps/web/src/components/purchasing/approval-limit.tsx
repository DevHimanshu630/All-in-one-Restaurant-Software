"use client";

import { useState } from "react";
import { useLoad } from "@/components/inventory/shared";
import { useSession } from "@/components/session/session-provider";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { can } from "@/lib/auth";
import { formatInr, parseRupees, rupeesInput } from "@/lib/money";
import { getOutletSettings, updateOutletSettings } from "@/lib/outlet-settings";

/**
 * How large an order a manager may approve at this outlet. Everyone who
 * works with orders reads it; only the owner changes it.
 */
export function ApprovalLimit({ outletId }: { outletId: string }) {
  const { session } = useSession();
  const owner = can(session, "business.manage");
  // Someone who may not read the outlet settings simply does not see the line.
  const settings = useLoad(`approval-limit:${outletId}`, (signal) => getOutletSettings(outletId, signal).catch(() => null));
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (!settings.data) return null;
  const limit = settings.data.settings.purchaseApprovalLimitPaise;

  const save = async () => {
    const value = text.trim() === "" ? 0 : parseRupees(text);
    if (value === undefined) return setError("Enter an amount such as 50000, or leave it empty for no limit.");
    setBusy(true);
    setError(undefined);
    try {
      await updateOutletSettings(outletId, { purchaseApprovalLimitPaise: value });
      setEditing(false);
      settings.reload();
    } catch (caught) {
      setError(caught instanceof ApiError ? (caught.details[0]?.message ?? caught.message) : "Not saved. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!editing) {
    return (
      <p className="text-sm text-muted">
        {limit === 0 ? (
          "A manager may approve an order of any amount."
        ) : (
          <>
            A manager may approve orders up to <span className="font-semibold text-ink">{formatInr(limit, { trim: true })}</span>. Larger ones need the owner.
          </>
        )}
        {owner && (
          <button type="button" onClick={() => (setText(limit === 0 ? "" : rupeesInput(limit)), setError(undefined), setEditing(true))} className="ml-2 font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
            Change the limit
          </button>
        )}
      </p>
    );
  }
  return (
    <form
      noValidate
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <TextField label="Largest order a manager may approve" optional prefix="₹" inputMode="decimal" value={text} onChange={(event) => (setText(event.target.value), setError(undefined))} error={error} hint={error ? undefined : "Leave empty for no limit."} className="w-72" autoFocus />
      <Button type="submit" size="lg" loading={busy} className="mb-[26px]">
        Save
      </Button>
      <Button variant="secondary" size="lg" onClick={() => setEditing(false)} className="mb-[26px]">
        Cancel
      </Button>
    </form>
  );
}
