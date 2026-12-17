"use client";

import { Copy, Search } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { FoodMark } from "@/components/menu/food-mark";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SaveBar } from "@/components/ui/save-bar";
import { SelectField } from "@/components/ui/select-field";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { type Channel, parseRupees, rupeesText } from "@/lib/menu";
import { formatInr } from "@/lib/money";
import { CHANNEL_LABELS, copyChannelMenu, copyOutletMenu, getOutletMenuSetup, type OutletMenuSetup, setChannelPrices, setOutletMenuSwitches, type SetupItem, soldOutText } from "@/lib/outlet-menu";
import type { Outlet } from "@/lib/outlets";
import { OutletHeader, WithOutlet } from "./outlet-tabs";

const message = (error: unknown) => (error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
const priceKey = (itemId: string, variantId: string | null) => `${itemId}:${variantId ?? ""}`;

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-50", checked ? "bg-brand" : "bg-line")}
    >
      <span aria-hidden className={cn("absolute left-0.5 top-0.5 size-5 rounded-full bg-surface shadow transition-transform", checked && "translate-x-5")} />
    </button>
  );
}

function CopyDialog({ outlet, channel, orderTypes, onClose, onCopied }: { outlet: Outlet; channel: Channel | null; orderTypes: Channel[]; onClose: () => void; onCopied: (setup: OutletMenuSetup, text: string) => void }) {
  const { session } = useSession();
  const others = session.outlets.filter((o) => o.id !== outlet.id);
  const sources: { value: string; label: string }[] = channel
    ? [{ value: "all", label: "All order types (clear this order type's own changes)" }, ...orderTypes.filter((c) => c !== channel).map((c) => ({ value: c, label: CHANNEL_LABELS[c] }))]
    : others.map((o) => ({ value: o.id, label: o.name }));
  const [from, setFrom] = useState(sources[0]?.value ?? "");
  const [alert, setAlert] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function copy() {
    setBusy(true);
    setAlert(undefined);
    try {
      if (channel) {
        const setup = await copyChannelMenu(outlet.id, from === "all" ? null : (from as Channel), channel);
        onCopied(setup, from === "all" ? `${CHANNEL_LABELS[channel]} now follows the outlet menu.` : `${CHANNEL_LABELS[channel]} now has the same items and prices as ${CHANNEL_LABELS[from as Channel]}.`);
      } else {
        const setup = await copyOutletMenu(outlet.id, from);
        onCopied(setup, `${outlet.name} now sells what ${others.find((o) => o.id === from)?.name} sells.`);
      }
    } catch (error) {
      setAlert(message(error));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={channel ? `Copy to ${CHANNEL_LABELS[channel]}` : "Copy menu from another outlet"}
      description={channel ? "The items included and their prices for this order type are replaced by the ones you copy." : `This replaces which items ${outlet.name} sells, for every order type. Prices are not copied.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void copy()} loading={busy} disabled={sources.length === 0}>
            Copy
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {alert && <FormAlert message={alert} />}
        {sources.length === 0 ? (
          <p className="text-sm text-muted">There is no other outlet you work at to copy from.</p>
        ) : (
          <SelectField label="Copy from" name="from" value={from} onChange={(e) => setFrom(e.target.value)}>
            {sources.map((source) => (
              <option key={source.value} value={source.value}>
                {source.label}
              </option>
            ))}
          </SelectField>
        )}
      </div>
    </Dialog>
  );
}

function MenuSetup({ outlet }: { outlet: Outlet }) {
  const [channel, setChannel] = useState<Channel | null>(null);
  const [setup, setSetup] = useState<OutletMenuSetup>();
  const [failed, setFailed] = useState(false);
  /** Switches changed but not saved: id → on. */
  const [categorySwitches, setCategorySwitches] = useState<Record<string, boolean>>({});
  const [itemSwitches, setItemSwitches] = useState<Record<string, boolean>>({});
  /** Channel prices changed but not saved. */
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [alert, setAlert] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);

  const show = (loaded: OutletMenuSetup) => {
    setSetup(loaded);
    setCategorySwitches({});
    setItemSwitches({});
    setPrices({});
    setErrors({});
  };

  useEffect(() => {
    const controller = new AbortController();
    getOutletMenuSetup(outlet.id, channel, controller.signal)
      .then(show)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [outlet.id, channel]);

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The menu could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!setup) return <Spinner label="Loading the menu" />;

  const dirty = Object.keys(categorySwitches).length + Object.keys(itemSwitches).length + Object.keys(prices).length > 0;
  const categoryOn = (id: string, saved: boolean) => categorySwitches[id] ?? saved;
  const itemOn = (item: SetupItem) => itemSwitches[item.id] ?? item.on;
  const toggle = (kind: "category" | "item", id: string, saved: boolean, on: boolean) => {
    const set = kind === "category" ? setCategorySwitches : setItemSwitches;
    // Back to the saved value is not a change.
    set((current) => (on === saved ? Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)) : { ...current, [id]: on }));
    setAlert(undefined);
    setNotice(undefined);
  };
  const query = search.trim().toLowerCase();
  const matches = (item: SetupItem) => query === "" || item.name.toLowerCase().includes(query) || (item.code ?? "").toLowerCase().includes(query);

  const switchTo = (next: Channel | null) => {
    if (next === channel) return;
    if (dirty && !window.confirm("You have changes that are not saved. Leave them?")) return;
    setSetup(undefined);
    setNotice(undefined);
    setAlert(undefined);
    setChannel(next);
  };

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!setup) return;
    const problems: Record<string, string> = {};
    for (const [key, text] of Object.entries(prices)) {
      if (text.trim() !== "" && parseRupees(text) === undefined) problems[key] = "Enter an amount such as 269 or 269.50.";
    }
    setErrors(problems);
    setAlert(undefined);
    setNotice(undefined);
    if (Object.keys(problems).length > 0) return setAlert("Some prices need your attention. They are marked below.");
    setSaving(true);
    try {
      if (channel) {
        const byItem = new Map<string, { variantId: string | null; channel: Channel; pricePaise: number | null }[]>();
        for (const [key, text] of Object.entries(prices)) {
          const [itemId, variantId] = key.split(":");
          byItem.set(itemId, [...(byItem.get(itemId) ?? []), { variantId: variantId || null, channel, pricePaise: text.trim() === "" ? null : parseRupees(text)! }]);
        }
        for (const [itemId, list] of byItem) await setChannelPrices(itemId, outlet.id, list);
      }
      const next = await setOutletMenuSwitches(outlet.id, {
        channel,
        categories: Object.entries(categorySwitches).map(([id, on]) => ({ id, on })),
        items: Object.entries(itemSwitches).map(([id, on]) => ({ id, on })),
      });
      show(next);
      setNotice("Saved. It applies to new orders.");
    } catch (error) {
      setAlert(message(error));
    } finally {
      setSaving(false);
    }
  }

  const priceBox = (item: SetupItem, variant: SetupItem["variants"][number] | null) => {
    const key = priceKey(item.id, variant?.id ?? null);
    const saved = variant ? variant.ownPricePaise : item.ownPricePaise;
    const inherited = variant ? variant.pricePaise : item.pricePaise;
    const value = prices[key] ?? (saved === null ? "" : rupeesText(saved));
    return (
      <div key={key} className="w-full sm:w-36">
        <div className={cn("flex h-10 items-center rounded-control border bg-surface focus-within:outline-2 focus-within:outline-offset-1", errors[key] ? "border-danger focus-within:outline-danger" : "border-line focus-within:border-brand focus-within:outline-brand")}>
          <span className="pl-2.5 text-sm text-muted">{variant ? `${variant.name} ₹` : "₹"}</span>
          <input
            aria-label={`${item.name}${variant ? `, ${variant.name}` : ""}, ${CHANNEL_LABELS[channel!]} price`}
            inputMode="decimal"
            maxLength={12}
            placeholder={rupeesText(saved === null ? inherited : saved)}
            value={value}
            onChange={(e) => {
              const text = e.target.value;
              const unchanged = text.trim() === (saved === null ? "" : rupeesText(saved));
              setPrices((current) => (unchanged ? Object.fromEntries(Object.entries(current).filter(([k]) => k !== key)) : { ...current, [key]: text }));
              setErrors((current) => Object.fromEntries(Object.entries(current).filter(([k]) => k !== key)));
              setAlert(undefined);
              setNotice(undefined);
            }}
            className="h-full min-w-0 flex-1 rounded-control bg-transparent px-1.5 text-right text-[15px] tabular-nums text-ink outline-none placeholder:text-muted/60"
          />
        </div>
        {errors[key] && <p className="mt-1 text-sm text-danger">{errors[key]}</p>}
      </div>
    );
  };

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="tablist" aria-label="Order type" className="inline-flex max-w-full self-start overflow-x-auto rounded-control border border-line bg-surface p-1">
          {[null, ...setup.orderTypes].map((value) => (
            <button key={value ?? "all"} type="button" role="tab" aria-selected={channel === value} onClick={() => switchTo(value)} className={cn("h-8 shrink-0 rounded px-3 text-sm font-medium", channel === value ? "bg-sidebar text-white" : "text-muted hover:text-ink")}>
              {value ? CHANNEL_LABELS[value] : "All order types"}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-control border border-line bg-surface px-3 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand sm:w-56 sm:flex-none">
            <Search aria-hidden className="size-4 shrink-0 text-muted" />
            <span className="sr-only">Search items</span>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search items" className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted/70" />
          </label>
          <Button variant="secondary" onClick={() => setCopying(true)} disabled={dirty}>
            <Copy aria-hidden className="size-4" />
            Copy from
          </Button>
        </div>
      </div>

      <p className="mb-4 rounded-card border border-line bg-surface px-5 py-3.5 text-sm text-muted">
        {channel
          ? `What ${setup.outletName} sells for ${CHANNEL_LABELS[channel].toLowerCase()} orders, and at what price. Leave a price empty to charge what the outlet normally charges.`
          : `What ${setup.outletName} sells. Everything on the menu is on until you switch it off here; other outlets are not affected.`}{" "}
        <Link href="/menu" className="font-medium text-brand hover:text-brand-strong hover:underline">
          Open the shared menu
        </Link>
      </p>

      <form onSubmit={onSubmit} noValidate>
        {alert && (
          <div className="mb-4">
            <FormAlert message={alert} />
          </div>
        )}
        {setup.items.length === 0 ? (
          <div className="rounded-card border border-line bg-surface p-10 text-center">
            <p className="font-medium text-ink">The menu is empty</p>
            <p className="mt-1 text-sm text-muted">Add categories and items on the Menu screen first.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {setup.categories.map((category) => {
              const items = setup.items.filter((item) => item.categoryId === category.id && matches(item));
              if (items.length === 0) return null;
              const on = categoryOn(category.id, category.on);
              const blocked = category.offForOutlet;
              const sold = on && !blocked ? items.filter((item) => itemOn(item) && !item.offForOutlet).length : 0;
              return (
                <section key={category.id} className="rounded-card border border-line bg-surface">
                  <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold text-ink">{category.name}</h2>
                      <p className="text-sm text-muted">{blocked ? "Not sold at this outlet" : on ? `${sold} of ${items.length} on` : "Whole category off"}</p>
                    </div>
                    <Switch checked={on && !blocked} disabled={blocked} onChange={(next) => toggle("category", category.id, category.on, next)} label={`Sell ${category.name}`} />
                  </div>
                  <ul className="divide-y divide-line">
                    {items.map((item) => {
                      const itemBlocked = blocked || item.offForOutlet;
                      const selling = on && itemOn(item) && !itemBlocked;
                      return (
                        <li key={item.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3", !selling && "bg-canvas/50")}>
                          <div className="flex min-w-0 flex-1 basis-48 items-start gap-2.5">
                            <FoodMark type={item.foodType} className="mt-0.5" />
                            <div className="min-w-0">
                              <p className={cn("truncate text-[15px] font-medium", selling ? "text-ink" : "text-muted")}>{item.name}</p>
                              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                                {item.offForOutlet && <span>Not sold at this outlet</span>}
                                {!channel && <span className="tabular-nums">{item.variants.length > 0 ? item.variants.map((v) => `${v.name} ${formatInr(v.pricePaise, { trim: true })}`).join(" · ") : formatInr(item.pricePaise, { trim: true })}</span>}
                                {item.unavailable && <Badge tone="warning">{soldOutText(item.unavailable.until)}</Badge>}
                              </p>
                            </div>
                          </div>
                          {channel && selling && <div className="flex w-full flex-wrap gap-2 sm:w-auto">{item.variants.length > 0 ? item.variants.map((variant) => priceBox(item, variant)) : priceBox(item, null)}</div>}
                          <Switch checked={itemOn(item) && !itemBlocked} disabled={itemBlocked || !on} onChange={(next) => toggle("item", item.id, item.on, next)} label={`Sell ${item.name}`} />
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
            {query !== "" && !setup.items.some(matches) && <p className="rounded-card border border-line bg-surface p-8 text-center text-sm text-muted">No item matches “{search.trim()}”.</p>}
          </div>
        )}

        <SaveBar message={notice ?? (dirty ? "You have changes that are not saved." : undefined)}>
          <Button variant="secondary" disabled={saving || !dirty} onClick={() => show(setup)}>
            Discard
          </Button>
          <Button type="submit" loading={saving} disabled={!dirty}>
            {saving ? "Saving" : "Save"}
          </Button>
        </SaveBar>
      </form>

      {copying && (
        <CopyDialog
          outlet={outlet}
          channel={channel}
          orderTypes={setup.orderTypes}
          onClose={() => setCopying(false)}
          onCopied={(next, text) => {
            setCopying(false);
            show(next);
            setNotice(text);
          }}
        />
      )}
    </>
  );
}

export function OutletMenuPage() {
  return (
    <RequirePermission permission="menu.manage">
      <div className="mx-auto max-w-4xl">
        <WithOutlet>
          {(outlet) => (
            <>
              <OutletHeader outlet={outlet} tab="menu" description="What this outlet sells, for each type of order." />
              <MenuSetup outlet={outlet} />
            </>
          )}
        </WithOutlet>
      </div>
    </RequirePermission>
  );
}
