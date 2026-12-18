"use client";

import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { RequirePermission } from "@/components/session/require-permission";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { createStation, getRoutes, type Routes, type Station, setRoutes, updateStation } from "@/lib/kitchen";
import { getOutletSettings, type OutletSettings, updateOutletSettings } from "@/lib/outlet-settings";
import type { Outlet } from "@/lib/outlets";
import { OutletHeader, WithOutlet } from "./outlet-tabs";

type Notice = { tone: "success" | "danger"; text: string };

/** Whole minutes from 1 to 240, or nothing. */
function minutesProblem(text: string, allowEmpty: boolean): string | undefined {
  if (text.trim() === "") return allowEmpty ? undefined : "Enter the minutes.";
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1 || value > 240) return "Enter whole minutes from 1 to 240.";
  return undefined;
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-3">
      <span>
        <span className="block text-[15px] font-medium text-ink">{label}</span>
        <span className="mt-0.5 block text-sm text-muted">{hint}</span>
      </span>
      <span className="relative mt-0.5 shrink-0">
        <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
        <span className="block h-7 w-12 rounded-full bg-line transition-colors peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand" />
        <span className="absolute left-0.5 top-0.5 size-6 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

function HowItWorks({ outletId, onNotice }: { outletId: string; onNotice: (notice: Notice) => void }) {
  const [saved, setSaved] = useState<OutletSettings>();
  const [target, setTarget] = useState("");
  const [accept, setAccept] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getOutletSettings(outletId, controller.signal)
      .then(({ settings }) => {
        setSaved(settings);
        setTarget(settings.kitchenTargetMinutes > 0 ? String(settings.kitchenTargetMinutes) : "");
        setAccept(settings.kitchenAcceptStep);
        setPrinting(settings.kotPrinting);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [outletId]);

  if (!saved) return <Spinner label="Loading" />;
  const minutes = target.trim() === "" ? 0 : Number(target);
  const dirty = minutes !== saved.kitchenTargetMinutes || accept !== saved.kitchenAcceptStep || printing !== saved.kotPrinting;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = minutesProblem(target, true);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const { settings } = await updateOutletSettings(outletId, { kitchenTargetMinutes: minutes, kitchenAcceptStep: accept, kotPrinting: printing });
      setSaved(settings);
      onNotice({ tone: "success", text: "The kitchen settings are saved." });
    } catch (caught) {
      const read = readFormError(caught);
      setError(read.fields.kitchenTargetMinutes);
      onNotice({ tone: "danger", text: read.message ?? "The settings could not be saved." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-label="How the kitchen works" className="rounded-card border border-line bg-surface">
      <h2 className="border-b border-line px-5 py-3 text-base font-semibold text-ink">How the kitchen works</h2>
      <div className="px-5 py-4">
        <div className="max-w-xs">
          <TextField
            label="Target time for a ticket (minutes)"
            inputMode="numeric"
            autoComplete="off"
            placeholder="No target"
            value={target}
            onChange={(e) => (setTarget(e.target.value), setError(undefined))}
            error={error}
            hint="A ticket turns amber shortly before this and red after it. Leave empty for no target."
          />
        </div>
        <div className="mt-2 divide-y divide-line">
          <Toggle label="The kitchen accepts each ticket first" hint="Adds an Accept button before Start preparing, so waiters can see the kitchen has noticed the order. Off: a ticket goes straight to preparing." checked={accept} onChange={setAccept} />
          <Toggle label="Print kitchen tickets on paper" hint="A ticket is printed when an order is sent, and for every cancellation. The kitchen screen works either way." checked={printing} onChange={setPrinting} />
        </div>
      </div>
      <div className="flex justify-end border-t border-line bg-canvas/60 px-5 py-3">
        <Button type="submit" loading={busy} disabled={!dirty}>
          Save
        </Button>
      </div>
    </form>
  );
}

function StationDialog({ outletId, station, onClose, onSaved }: { outletId: string; station?: Station; onClose: () => void; onSaved: (text: string) => void }) {
  const [name, setName] = useState(station?.name ?? "");
  const [target, setTarget] = useState(station?.targetMinutes ? String(station.targetMinutes) : "");
  const [fields, setFields] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems = { name: name.trim().length < 2 ? "Enter a name, for example Tandoor." : undefined, targetMinutes: minutesProblem(target, true) };
    setFields(problems);
    if (problems.name || problems.targetMinutes) return;
    setBusy(true);
    setFormError(undefined);
    try {
      const input = { name: name.trim(), targetMinutes: target.trim() === "" ? null : Number(target) };
      const saved = station ? await updateStation(station.id, input) : await createStation(outletId, input);
      onSaved(station ? `${saved.name} is saved.` : `${saved.name} is added. Choose below what it cooks.`);
      onClose();
    } catch (error) {
      const read = readFormError(error);
      setFields(read.fields);
      setFormError(Object.keys(read.fields).length > 0 ? undefined : read.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={station ? "Change station" : "Add a station"} description="A station is a place in the kitchen with its own screen or printer: tandoor, bar, sweets.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <FormAlert message={formError} />}
        <TextField label="Name" autoFocus autoComplete="off" maxLength={30} placeholder="Tandoor" value={name} onChange={(e) => (setName(e.target.value), setFields((f) => ({ ...f, name: undefined })))} error={fields.name} />
        <TextField label="Its own target time (minutes)" inputMode="numeric" autoComplete="off" placeholder="Same as the outlet" value={target} onChange={(e) => (setTarget(e.target.value), setFields((f) => ({ ...f, targetMinutes: undefined })))} error={fields.targetMinutes} hint="Only if this station is faster or slower than the rest." />
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {station ? "Save" : "Add station"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Kitchen({ outlet }: { outlet: Outlet }) {
  const [routes, setRoutesState] = useState<Routes>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Station | "new">();
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState<string>();
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => {
    const controller = new AbortController();
    getRoutes(outlet.id, controller.signal)
      .then(setRoutesState)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [outlet.id, reload]);

  async function change(station: Station, input: Parameters<typeof updateStation>[1], message: string) {
    setBusy(station.id);
    setNotice(undefined);
    try {
      await updateStation(station.id, input);
      setNotice({ tone: "success", text: message });
      setReload((n) => n + 1);
    } catch (error) {
      setNotice({ tone: "danger", text: readFormError(error).message ?? "Something went wrong. Please try again." });
    } finally {
      setBusy(undefined);
    }
  }
  async function route(input: Parameters<typeof setRoutes>[1], what: string, stationId: string | null, fallback: string) {
    setNotice(undefined);
    try {
      const saved = await setRoutes(outlet.id, input);
      setRoutesState(saved);
      const station = saved.stations.find((s) => s.id === stationId)?.name;
      setNotice({ tone: "success", text: station ? `${what} now goes to ${station}. Tickets already in the kitchen stay where they are.` : `${what} now goes to ${fallback}.` });
    } catch (error) {
      setNotice({ tone: "danger", text: readFormError(error).message ?? "That could not be saved. Please try again." });
    }
  }

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The kitchen setup could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!routes) return <Spinner label="Loading" />;
  const active = routes.stations.filter((s) => s.status === "active");
  const fallback = routes.stations.find((s) => s.isDefault);
  const select = "h-10 w-full max-w-[13rem] rounded-control border border-line bg-surface px-2 text-sm text-ink focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand";

  return (
    <div className="space-y-5">
      {notice && (
        <div role={notice.tone === "danger" ? "alert" : "status"} className={cn("rounded-control border px-4 py-3 text-sm text-ink", notice.tone === "success" ? "border-success/25 bg-success-soft" : "border-danger/25 bg-danger-soft")}>
          {notice.text}
        </div>
      )}

      <HowItWorks outletId={outlet.id} onNotice={setNotice} />

      <section aria-label="Stations" className="rounded-card border border-line bg-surface">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div>
            <h2 className="text-base font-semibold text-ink">Stations</h2>
            <p className="text-sm text-muted">With one station the whole kitchen sees every ticket. Add stations to give each its own screen.</p>
          </div>
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden className="size-4" />
            Add station
          </Button>
        </div>
        <ul className="divide-y divide-line">
          {routes.stations.map((station) => (
            <li key={station.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-ink">
                  {station.name}
                  {station.isDefault && <Badge tone="success">Default</Badge>}
                  {station.status === "inactive" && <Badge>Switched off</Badge>}
                </p>
                <p className="mt-0.5 text-sm text-muted">
                  {station.isDefault ? "Cooks everything that has no station of its own" : station.categoryCount + station.itemCount === 0 ? "Cooks nothing yet" : [station.categoryCount > 0 ? `${station.categoryCount} ${station.categoryCount === 1 ? "category" : "categories"}` : "", station.itemCount > 0 ? `${station.itemCount} ${station.itemCount === 1 ? "item" : "items"}` : ""].filter(Boolean).join(" and ")}
                  {station.targetMinutes ? ` · target ${station.targetMinutes} min` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {station.status === "active" && !station.isDefault && (
                  <Button variant="secondary" size="sm" loading={busy === station.id} aria-label={`${station.name}: make default`} onClick={() => void change(station, { isDefault: true }, `${station.name} is now the default station.`)}>
                    Make default
                  </Button>
                )}
                <Button variant="secondary" size="sm" aria-label={`${station.name}: change`} onClick={() => setEditing(station)}>
                  Change
                </Button>
                {!station.isDefault &&
                  (station.status === "active" ? (
                    <Button variant="ghost" size="sm" loading={busy === station.id} aria-label={`${station.name}: switch off`} onClick={() => void change(station, { status: "inactive" }, `${station.name} is switched off. Its food now goes to ${fallback?.name ?? "the default station"}.`)}>
                      Switch off
                    </Button>
                  ) : (
                    <Button variant="secondary" size="sm" loading={busy === station.id} aria-label={`${station.name}: switch on`} onClick={() => void change(station, { status: "active" }, `${station.name} is switched on.`)}>
                      Switch on
                    </Button>
                  ))}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {active.length > 1 && (
        <section aria-label="Which station cooks what" className="rounded-card border border-line bg-surface">
          <div className="border-b border-line px-5 py-3">
            <h2 className="text-base font-semibold text-ink">Which station cooks what</h2>
            <p className="text-sm text-muted">Choose a station for each category. Open a category to send a single item somewhere else. Changes are saved as you make them.</p>
          </div>
          {routes.categories.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">The menu has no categories yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {routes.categories.map((category) => {
                const expanded = open.has(category.id);
                const own = category.items.filter((item) => item.stationId).length;
                const categoryStation = active.find((s) => s.id === category.stationId) ?? fallback;
                return (
                  <li key={category.id}>
                    <div className="flex items-center justify-between gap-3 px-5 py-3">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() =>
                          setOpen((current) => {
                            const next = new Set(current);
                            if (next.has(category.id)) next.delete(category.id);
                            else next.add(category.id);
                            return next;
                          })
                        }
                        className="flex min-w-0 flex-1 items-center gap-2 rounded text-left focus-visible:outline-2 focus-visible:outline-brand"
                      >
                        {expanded ? <ChevronDown aria-hidden className="size-4 shrink-0 text-muted" /> : <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />}
                        <span className="min-w-0">
                          <span className="block truncate text-[15px] font-medium text-ink">{category.name}</span>
                          <span className="block text-xs text-muted">
                            {category.items.length} {category.items.length === 1 ? "item" : "items"}
                            {own > 0 ? ` · ${own} sent elsewhere` : ""}
                          </span>
                        </span>
                      </button>
                      <select aria-label={`Station for ${category.name}`} className={select} value={category.stationId ?? ""} onChange={(e) => void route({ categories: [{ categoryId: category.id, stationId: e.target.value || null }] }, category.name, e.target.value || null, fallback?.name ?? "the default station")}>
                        <option value="">{fallback ? `${fallback.name} (default)` : "Default station"}</option>
                        {active
                          .filter((s) => !s.isDefault)
                          .map((station) => (
                            <option key={station.id} value={station.id}>
                              {station.name}
                            </option>
                          ))}
                      </select>
                    </div>
                    {expanded && (
                      <ul className="divide-y divide-line border-t border-line bg-canvas/40">
                        {category.items.length === 0 && <li className="px-5 py-3 pl-11 text-sm text-muted">No items in this category.</li>}
                        {category.items.map((item) => (
                          <li key={item.id} className="flex items-center justify-between gap-3 py-2 pl-11 pr-5">
                            <span className="min-w-0 truncate text-sm text-ink">{item.name}</span>
                            <select aria-label={`Station for ${item.name}`} className={select} value={item.stationId ?? ""} onChange={(e) => void route({ items: [{ itemId: item.id, stationId: e.target.value || null }] }, item.name, e.target.value || null, `${categoryStation?.name ?? "its category's station"}, like the rest of ${category.name}`)}>
                              <option value="">Same as {category.name}</option>
                              {active.map((station) => (
                                <option key={station.id} value={station.id}>
                                  {station.name}
                                </option>
                              ))}
                            </select>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {editing && <StationDialog outletId={outlet.id} station={editing === "new" ? undefined : editing} onClose={() => setEditing(undefined)} onSaved={(text) => (setNotice({ tone: "success", text }), setReload((n) => n + 1))} />}
    </div>
  );
}

export function OutletKitchenPage() {
  return (
    <RequirePermission permission="restaurant.manage">
      <div className="mx-auto max-w-4xl">
        <WithOutlet>
          {(outlet) => (
            <>
              <OutletHeader outlet={outlet} tab="kitchen" description="The kitchen's stations, what each one cooks, and how long a ticket should take." />
              <Kitchen outlet={outlet} />
            </>
          )}
        </WithOutlet>
      </div>
    </RequirePermission>
  );
}
