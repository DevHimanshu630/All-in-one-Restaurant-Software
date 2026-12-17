"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { SaveBar } from "@/components/ui/save-bar";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { getItemPrices, type ItemPrices, parseRupees, rupeesText, setOutletPrices } from "@/lib/menu";
import { formatInr } from "@/lib/money";

/** One price box: an outlet, and the item or one of its sizes. */
const key = (outletId: string, variantId: string | null) => `${outletId}:${variantId ?? ""}`;

function toValues(prices: ItemPrices): Record<string, string> {
  const values: Record<string, string> = {};
  for (const outlet of prices.outlets) {
    for (const price of outlet.prices) {
      // Prices for one order channel are set on the channel menu, not here.
      if (price.channel === null) values[key(outlet.outletId, price.variantId)] = rupeesText(price.pricePaise);
    }
  }
  return values;
}

function Prices() {
  const [prices, setPrices] = useState<ItemPrices>();
  const [phase, setPhase] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id");
    const controller = new AbortController();
    (id ? getItemPrices(id, controller.signal) : Promise.reject(new ApiError("Item not found.", 404, "NOT_FOUND")))
      .then((loaded) => {
        setPrices(loaded);
        setValues(toValues(loaded));
        setPhase("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPhase(error instanceof ApiError && (error.status === 404 || error.status === 400) ? "missing" : "failed");
      });
    return () => controller.abort();
  }, []);

  if (phase === "loading") return <Spinner label="Loading" />;
  if (phase !== "ready" || !prices) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">{phase === "missing" ? "This item does not exist" : "The prices could not be loaded"}</p>
        <p className="mt-1 text-sm text-muted">{phase === "missing" ? "It may have been opened from an old link." : "Something went wrong. Please try again."}</p>
        <Link href="/menu" className="mt-4 inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
          Back to the menu
        </Link>
      </div>
    );
  }

  /** The rows to price: the item itself, or each of its sizes. */
  const rows = prices.variants.length > 0 ? prices.variants.map((v) => ({ variantId: v.id as string | null, label: v.name, menuPaise: v.pricePaise })) : [{ variantId: null, label: "Price", menuPaise: prices.pricePaise }];
  const saved = toValues(prices);
  const text = (k: string) => (values[k] ?? "").trim();
  const dirty = prices.outlets.some((o) => rows.some((r) => text(key(o.outletId, r.variantId)) !== (saved[key(o.outletId, r.variantId)] ?? "")));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!prices) return;
    const problems: Record<string, string> = {};
    for (const outlet of prices.outlets) {
      for (const row of rows) {
        const k = key(outlet.outletId, row.variantId);
        if (text(k) !== "" && parseRupees(text(k)) === undefined) problems[k] = "Enter an amount such as 269 or 269.50.";
      }
    }
    setErrors(problems);
    setAlert(undefined);
    setNotice(undefined);
    if (Object.keys(problems).length > 0) return setAlert("Some prices need your attention. They are marked below.");
    setSaving(true);
    try {
      let latest = prices;
      for (const outlet of prices.outlets) {
        const changed = rows
          .filter((row) => text(key(outlet.outletId, row.variantId)) !== (saved[key(outlet.outletId, row.variantId)] ?? ""))
          .map((row) => ({ variantId: row.variantId, pricePaise: text(key(outlet.outletId, row.variantId)) === "" ? null : parseRupees(text(key(outlet.outletId, row.variantId)))! }));
        if (changed.length > 0) latest = await setOutletPrices(prices.itemId, outlet.outletId, changed);
      }
      setPrices(latest);
      setValues(toValues(latest));
      setNotice("Prices saved. They apply to new orders.");
    } catch (error) {
      setAlert(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="mb-6">
        <Link href="/menu" className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
          ← Menu
        </Link>
        <div className="mt-2">
          <PageHeader title={`Prices by outlet: ${prices.name}`} description="Leave a box empty to charge the menu price at that outlet. A price here applies to new orders at that outlet only." />
        </div>
      </div>

      {prices.outlets.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">You are not assigned to an outlet</p>
          <p className="mt-1 text-sm text-muted">Ask the owner to assign you to one to set its prices.</p>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {alert && <FormAlert message={alert} />}
          {prices.outlets.map((outlet) => (
            <section key={outlet.outletId} className="rounded-card border border-line bg-surface">
              <h2 className="border-b border-line px-5 py-3.5 text-base font-semibold text-ink">{outlet.outletName}</h2>
              <ul className="divide-y divide-line">
                {rows.map((row) => {
                  const k = key(outlet.outletId, row.variantId);
                  const own = text(k) !== "";
                  return (
                    <li key={k} className="grid gap-x-4 gap-y-2 px-5 py-3.5 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center">
                      <div className="min-w-0">
                        <p className="text-[15px] font-medium text-ink">{row.label}</p>
                        <p className="text-sm text-muted">
                          Menu price {formatInr(row.menuPaise, { trim: true })}
                          {own && parseRupees(text(k)) !== undefined && parseRupees(text(k)) !== row.menuPaise && <span className="text-brand-strong"> · this outlet charges its own price</span>}
                        </p>
                      </div>
                      <div>
                        <div className={cn("flex h-11 items-center rounded-control border bg-surface focus-within:outline-2 focus-within:outline-offset-1", errors[k] ? "border-danger focus-within:outline-danger" : "border-line focus-within:border-brand focus-within:outline-brand")}>
                          <span className="pl-3 text-sm text-muted">₹</span>
                          <input
                            aria-label={`${outlet.outletName}, ${row.label === "Price" ? "price" : row.label}`}
                            inputMode="decimal"
                            maxLength={12}
                            placeholder={rupeesText(row.menuPaise)}
                            value={values[k] ?? ""}
                            onChange={(e) => {
                              setValues((v) => ({ ...v, [k]: e.target.value }));
                              setErrors((v) => Object.fromEntries(Object.entries(v).filter(([name]) => name !== k)));
                              setAlert(undefined);
                              setNotice(undefined);
                            }}
                            className="h-full min-w-0 flex-1 rounded-control bg-transparent px-2 text-[15px] text-ink outline-none placeholder:text-muted/60"
                          />
                        </div>
                        {errors[k] && <p className="mt-1 text-sm text-danger">{errors[k]}</p>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <SaveBar message={notice ?? (dirty ? "You have changes that are not saved." : undefined)}>
            <Button variant="secondary" disabled={saving || !dirty} onClick={() => { setValues(toValues(prices)); setErrors({}); setAlert(undefined); setNotice(undefined); }}>
              Discard
            </Button>
            <Button type="submit" loading={saving} disabled={!dirty}>
              {saving ? "Saving" : "Save prices"}
            </Button>
          </SaveBar>
        </form>
      )}
    </>
  );
}

export function OutletPricesPage() {
  return (
    <RequirePermission permission="menu.manage">
      <div className="mx-auto max-w-3xl">
        <Prices />
      </div>
    </RequirePermission>
  );
}
