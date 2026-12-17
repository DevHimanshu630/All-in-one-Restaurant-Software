"use client";

import { Pencil, Plus, Power, Star } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { ActionMenu } from "@/components/ui/action-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { createTaxRate, formatRate, listTaxRates, parseRate, type TaxRate, updateTaxRate } from "@/lib/menu";

function RateDialog({ rate, onClose, onSaved }: { rate?: TaxRate; onClose: () => void; onSaved: (rate: TaxRate) => void }) {
  const [name, setName] = useState(rate?.name ?? "");
  const [percent, setPercent] = useState(rate ? String(Number((rate.rateBps / 100).toFixed(2))) : "");
  const [nameTouched, setNameTouched] = useState(Boolean(rate));
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [alert, setAlert] = useState<string>();
  const [saving, setSaving] = useState(false);
  const bps = parseRate(percent);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems = {
      rateBps: bps === undefined ? "Enter a percentage such as 5 or 2.5." : undefined,
      name: name.trim().length < 2 ? "Enter a name, for example GST 5%." : undefined,
    };
    setErrors(problems);
    setAlert(undefined);
    if (problems.rateBps || problems.name || bps === undefined) return;
    setSaving(true);
    try {
      onSaved(rate ? await updateTaxRate(rate.id, { name, rateBps: bps }) : await createTaxRate({ name, rateBps: bps }));
    } catch (error) {
      const { fields, message } = readFormError(error);
      setErrors(fields);
      setAlert(message);
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={rate ? "Edit GST rate" : "Add GST rate"}
      description={rate && rate.usedBy > 0 ? `Used by ${rate.usedBy === 1 ? "1 category or item" : `${rate.usedBy} categories and items`}. A change applies to new bills only.` : "Bills show a rate as CGST and SGST in equal halves."}
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4 pb-5">
        {alert && <FormAlert message={alert} />}
        <TextField
          label="Rate (%)"
          name="rateBps"
          inputMode="decimal"
          autoComplete="off"
          autoFocus
          maxLength={6}
          value={percent}
          onChange={(e) => {
            setPercent(e.target.value);
            setErrors((v) => ({ ...v, rateBps: undefined }));
            // Suggest a name from the rate until the person types their own.
            const next = parseRate(e.target.value);
            if (!nameTouched) setName(next === undefined ? "" : next === 0 ? "No GST" : `GST ${formatRate(next)}`);
          }}
          error={errors.rateBps}
          hint={bps !== undefined && bps > 0 ? `CGST ${formatRate(bps / 2)} + SGST ${formatRate(bps / 2)}` : undefined}
        />
        <TextField
          label="Name"
          name="name"
          autoComplete="off"
          maxLength={40}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameTouched(true);
            setErrors((v) => ({ ...v, name: undefined }));
          }}
          error={errors.name}
          hint="As it appears when choosing a rate for an item."
        />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {saving ? "Saving" : rate ? "Save rate" : "Add rate"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Rates() {
  const [rates, setRates] = useState<TaxRate[]>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<TaxRate | "new">();
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string }>();

  useEffect(() => {
    const controller = new AbortController();
    listTaxRates(controller.signal)
      .then(setRates)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [reload]);

  async function change(rate: TaxRate, input: Parameters<typeof updateTaxRate>[1], success: string) {
    setNotice(undefined);
    try {
      await updateTaxRate(rate.id, input);
      setNotice({ tone: "success", text: success });
      setReload((n) => n + 1);
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof ApiError ? error.message : "Something went wrong. Please try again." });
    }
  }

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The GST rates could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!rates) return <Spinner label="Loading" />;

  return (
    <>
      <div className="mb-6">
        <Link href="/menu" className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
          ← Menu
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <PageHeader title="GST rates" description="The rates your items are billed with. Items use the default unless they, or their category, have another rate." />
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden className="size-4" />
            Add rate
          </Button>
        </div>
      </div>

      <p className="mb-4 rounded-card border border-line bg-surface px-5 py-3.5 text-sm text-muted">
        Please confirm the right rate for your restaurant with your accountant. A change applies to new bills; bills already issued keep the tax they were made with.
      </p>

      {notice && (
        <div role="status" className={cn("mb-4 rounded-control border px-4 py-3 text-sm text-ink", notice.tone === "success" ? "border-success/25 bg-success-soft" : "border-danger/25 bg-danger-soft")}>
          {notice.text}
        </div>
      )}

      <ul className="divide-y divide-line rounded-card border border-line bg-surface">
        {rates.map((rate) => (
          <li key={rate.id} className={cn("flex items-center gap-4 px-5 py-4", rate.status === "inactive" && "bg-canvas/50")}>
            <span className="flex h-11 w-16 shrink-0 items-center justify-center rounded-control bg-brand-soft text-base font-semibold tabular-nums text-brand-strong">{formatRate(rate.rateBps)}</span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-ink">
                {rate.name}
                {rate.isDefault && <Badge tone="success">Default</Badge>}
                {rate.status === "inactive" && <Badge>Switched off</Badge>}
              </p>
              <p className="mt-0.5 text-sm text-muted">
                {rate.rateBps === 0 ? "No tax on the bill" : `CGST ${formatRate(rate.cgstBps)} + SGST ${formatRate(rate.sgstBps)}`}
                {" · "}
                {rate.usedBy === 0 ? "not chosen for any category or item" : rate.usedBy === 1 ? "chosen for 1 category or item" : `chosen for ${rate.usedBy} categories and items`}
              </p>
            </div>
            <ActionMenu
              label={`Actions for ${rate.name}`}
              items={[
                { label: "Edit", icon: Pencil, onSelect: () => setEditing(rate) },
                ...(rate.isDefault || rate.status === "inactive" ? [] : [{ label: "Make default", icon: Star, onSelect: () => void change(rate, { isDefault: true }, `${rate.name} is now the default.`) }]),
                ...(rate.isDefault
                  ? []
                  : rate.status === "active"
                    ? [{ label: "Switch off", icon: Power, onSelect: () => void change(rate, { status: "inactive" }, `${rate.name} is switched off. It can no longer be chosen.`) }]
                    : [{ label: "Switch on", icon: Power, onSelect: () => void change(rate, { status: "active" }, `${rate.name} is switched on.`) }]),
              ]}
            />
          </li>
        ))}
      </ul>

      {editing && (
        <RateDialog
          rate={editing === "new" ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onSaved={(rate) => {
            setEditing(undefined);
            setNotice({ tone: "success", text: `${rate.name} is saved.` });
            setReload((n) => n + 1);
          }}
        />
      )}
    </>
  );
}

export function TaxRatesPage() {
  return (
    <RequirePermission permission="business.manage">
      <div className="mx-auto max-w-3xl">
        <Rates />
      </div>
    </RequirePermission>
  );
}
