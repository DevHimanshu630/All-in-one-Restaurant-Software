"use client";

import { ChevronDown, Lock, Search, X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { useSession } from "@/components/session/session-provider";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { can, homePath, type Session, type SessionOutlet } from "@/lib/auth";
import { istDate } from "@/lib/bills";
import { cn } from "@/lib/cn";
import { type BaseUnit, baseText, friendlyText, type Item, listItems, type UnitOption } from "@/lib/inventory";

export type TabKey = "stock" | "items" | "purchases" | "wastage" | "adjustments" | "counts" | "transfers" | "expiry" | "movements" | "valuation" | "reports";

const TABS: { key: TabKey; label: string; href: string; any: string[] }[] = [
  { key: "stock", label: "Stock", href: "/inventory", any: ["inventory.view"] },
  { key: "items", label: "Items", href: "/inventory/items", any: ["inventory.view", "inventory.manage"] },
  { key: "purchases", label: "Purchases", href: "/inventory/purchases", any: ["inventory.view"] },
  { key: "wastage", label: "Wastage", href: "/inventory/wastage", any: ["inventory.view", "inventory.wastage"] },
  { key: "adjustments", label: "Adjustments", href: "/inventory/adjustments", any: ["inventory.view"] },
  { key: "counts", label: "Stock counts", href: "/inventory/counts", any: ["inventory.view", "inventory.manage"] },
  { key: "transfers", label: "Transfers", href: "/inventory/transfers", any: ["inventory.view"] },
  { key: "expiry", label: "Expiry", href: "/inventory/expiry", any: ["inventory.view", "inventory.wastage"] },
  { key: "movements", label: "Movements", href: "/inventory/movements", any: ["inventory.view"] },
  { key: "valuation", label: "Valuation", href: "/inventory/valuation", any: ["inventory.costs"] },
  { key: "reports", label: "Reports", href: "/inventory/reports", any: ["inventory.view"] },
];

const canAny = (session: Session, permissions: string[]) => permissions.some((permission) => can(session, permission));

/** A part of the software with its own row of tabs: inventory, recipes, purchasing. */
export interface Section<K extends string = string> {
  /** Names the row of tabs for screen readers, and the way back: "inventory". */
  name: string;
  tabs: { key: K; label: string; href: string; any: string[] }[];
}
const INVENTORY: Section<TabKey> = { name: "inventory", tabs: TABS };

/** The first screen of a section a person may open. */
export const sectionHome = (section: Section, session: Session): string | undefined => section.tabs.find((tab) => canAny(session, tab.any))?.href;
/** The first inventory screen a person may open. */
export const inventoryHome = (session: Session) => sectionHome(INVENTORY, session);

function Tabs({ section, current }: { section: Section; current: string }) {
  const { session } = useSession();
  const tabs = section.tabs.filter((tab) => canAny(session, tab.any));
  const active = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    // On a phone the row scrolls: bring the open tab into view.
    active.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [current]);
  if (tabs.length < 2) return null;
  return (
    <nav aria-label={section.name.charAt(0).toUpperCase() + section.name.slice(1)} className="-mx-4 mb-5 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
      <ul className="flex gap-1">
        {tabs.map((tab) => (
          <li key={tab.key} className="shrink-0">
            <Link ref={tab.key === current ? active : undefined} href={tab.href} aria-current={tab.key === current ? "page" : undefined} className={cn("-mb-px flex h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand", tab.key === current ? "border-brand text-brand-strong" : "border-transparent text-muted hover:text-ink")}>
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

interface PageProps<K extends string> {
  tab: K;
  title: string;
  description: string | ((outlet: SessionOutlet | null) => string);
  /** Buttons beside the heading. */
  action?: (outlet: SessionOutlet) => ReactNode;
  wide?: boolean;
  needsOutlet?: boolean;
  children: (outlet: SessionOutlet) => ReactNode;
}

/**
 * The frame of every screen of a section: who may open it, the heading, the
 * tabs, and the outlet the person is working at.
 */
export function SectionPage<K extends string>({ section, tab, title, description, action, wide = false, needsOutlet = true, children }: PageProps<K> & { section: Section<K> }) {
  const { session, outlet } = useSession();
  const allowed = canAny(session, section.tabs.find((entry) => entry.key === tab)?.any ?? []);
  if (!allowed) {
    const home = sectionHome(section, session);
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center py-16 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-canvas text-muted ring-1 ring-line">
          <Lock aria-hidden className="size-5" />
        </span>
        <h1 className="mt-4 text-lg font-semibold text-ink">You do not have access to this page</h1>
        <p className="mt-1.5 text-sm text-muted">Your role does not include it. Ask the restaurant owner if you need it.</p>
        <Link href={home ?? homePath(session)} className="mt-5 inline-flex h-10 items-center rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong">
          {home ? `Go to ${section.name}` : "Go to your home screen"}
        </Link>
      </div>
    );
  }
  return (
    <div className={cn("mx-auto", wide ? "max-w-7xl" : "max-w-6xl")}>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader title={title} description={typeof description === "string" ? description : description(outlet)} />
        {outlet && action && <div className="flex shrink-0 flex-wrap gap-2 print:hidden">{action(outlet)}</div>}
      </div>
      <div className="print:hidden">
        <Tabs section={section} current={tab} />
      </div>
      {outlet || !needsOutlet ? (
        // A new outlet starts every list from the top.
        <div key={outlet?.id}>{children(outlet as SessionOutlet)}</div>
      ) : (
        <Panel className="p-8 text-center">
          <p className="font-medium text-ink">You are not assigned to an outlet</p>
          <p className="mt-1 text-sm text-muted">Ask the restaurant owner to add you to the outlet you work at.</p>
        </Panel>
      )}
    </div>
  );
}

export function InventoryPage(props: PageProps<TabKey>) {
  return <SectionPage section={INVENTORY} {...props} />;
}

// --- Loading -------------------------------------------------------------------

/**
 * Loads something when `key` changes or `reload` is called. `data` stays on
 * screen while a newer copy loads, so lists do not flicker.
 */
export function useLoad<T>(key: string, load: (signal: AbortSignal) => Promise<T>): { data: T | undefined; failed: boolean; loading: boolean; reload: () => void; set: (data: T) => void } {
  const [state, setState] = useState<{ key: string; data?: T; failed: boolean }>({ key: "", failed: false });
  const [tick, setTick] = useState(0);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    const controller = new AbortController();
    loader
      .current(controller.signal)
      .then((data) => setState({ key, data, failed: false }))
      .catch(() => {
        if (!controller.signal.aborted) setState((old) => ({ ...old, key, failed: true }));
      });
    return () => controller.abort();
  }, [key, tick]);
  return {
    data: state.data,
    failed: state.failed && state.key === key,
    loading: state.key !== key,
    reload: () => setTick((value) => value + 1),
    set: (data) => setState({ key, data, failed: false }),
  };
}

/** Text typed into a search box, a moment after the person stops typing. */
export function useDebounced(value: string, delay = 300): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value.trim()), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

// --- Layout pieces -------------------------------------------------------------

export function Panel({ className, children, ...props }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("rounded-card border border-line bg-surface", className)} {...props}>
      {children}
    </div>
  );
}

export function Empty({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <Panel className="p-10 text-center">
      <p className="font-medium text-ink">{title}</p>
      {text && <p className="mx-auto mt-1 max-w-md text-sm text-muted">{text}</p>}
      {action && <div className="mt-4 flex justify-center gap-2">{action}</div>}
    </Panel>
  );
}

export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <Panel role="alert" className="p-8 text-center">
      <p className="font-medium text-ink">{what} could not be loaded.</p>
      <Button variant="secondary" className="mt-3" onClick={onRetry}>
        Try again
      </Button>
    </Panel>
  );
}

/** Shows the spinner, the error or the content, whichever applies. */
export function Loaded<T>({ state, what, children }: { state: { data: T | undefined; failed: boolean; reload: () => void }; what: string; children: (data: T) => ReactNode }) {
  if (state.failed && state.data === undefined) return <LoadError what={what} onRetry={state.reload} />;
  if (state.data === undefined) {
    return (
      <div className="py-10 text-center">
        <Spinner label="Loading" />
      </div>
    );
  }
  return <>{children(state.data)}</>;
}

export function Pager({ meta, shown, onPage }: { meta: { page: number; pageSize: number; total: number; totalPages: number }; shown: number; onPage: (page: number) => void }) {
  if (meta.total === 0) return null;
  const first = (meta.page - 1) * meta.pageSize + 1;
  return (
    <div className="mt-4 flex items-center justify-between gap-3 text-sm text-muted print:hidden">
      <p>
        {first}–{first + shown - 1} of {meta.total}
      </p>
      {meta.totalPages > 1 && (
        <div className="flex gap-2">
          <Button variant="secondary" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
            Previous
          </Button>
          <Button variant="secondary" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder, label }: { value: string; onChange: (value: string) => void; placeholder: string; label: string }) {
  return (
    <label className="flex h-11 w-full items-center gap-2 rounded-control border border-line bg-surface px-3 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand">
      <Search aria-hidden className="size-4 shrink-0 text-muted" />
      <span className="sr-only">{label}</span>
      <input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted/70" />
    </label>
  );
}

/** A table that scrolls sideways on a narrow screen instead of squeezing. */
export function Table({ label, head, children, foot }: { label: string; head: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    // `relative`: a visually hidden label in a far column must stay inside the scrolling box.
    <Panel className="relative overflow-x-auto print:overflow-visible print:border-0">
      <table aria-label={label} className="w-full min-w-max border-collapse text-sm">
        <thead>
          <tr className="border-b border-line bg-canvas/60 text-left text-xs font-medium uppercase tracking-wide text-muted">{head}</tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
        {foot && <tfoot className="border-t border-line bg-canvas/60 font-semibold text-ink">{foot}</tfoot>}
      </table>
    </Panel>
  );
}
export const th = "px-4 py-2.5 font-medium whitespace-nowrap";
export const thRight = `${th} text-right`;
export const td = "px-4 py-3 align-top";
export const tdRight = `${td} text-right tabular-nums whitespace-nowrap`;

/** A quantity in its base unit, with the everyday unit under it when that reads differently. */
export function Quantity({ value, unit, className }: { value: number; unit: BaseUnit; className?: string }) {
  const base = baseText(value, unit);
  const friendly = friendlyText(value, unit);
  return (
    <span className={cn("tabular-nums", className)}>
      <span className="font-medium">{base}</span>
      {friendly !== base && <span className="block text-xs font-normal text-muted">{friendly}</span>}
    </span>
  );
}

// --- Periods -------------------------------------------------------------------

export type Period = { from: string; to: string };
const PERIODS = [
  { key: "today", label: "Today", make: (): Period => ({ from: istDate(), to: istDate() }) },
  { key: "week", label: "Last 7 days", make: (): Period => ({ from: istDate(-6), to: istDate() }) },
  { key: "month", label: "Last 30 days", make: (): Period => ({ from: istDate(-29), to: istDate() }) },
] as const;
export const lastDays = (days: number): Period => ({ from: istDate(1 - days), to: istDate() });
export const periodProblem = (period: Period) => (period.from && period.to && period.from > period.to ? "The end date is before the start date." : undefined);

export function PeriodFilter({ value, onChange }: { value: Period; onChange: (period: Period) => void }) {
  const fromId = useId();
  const toId = useId();
  const problem = periodProblem(value);
  const input = "h-10 rounded-control border border-line bg-surface px-2.5 text-sm text-ink focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand";
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Period">
          {PERIODS.map((option) => {
            const made = option.make();
            const active = made.from === value.from && made.to === value.to;
            return (
              <button key={option.key} type="button" aria-pressed={active} onClick={() => onChange(made)} className={cn("h-9 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", active ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}>
                {option.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 text-sm text-muted">
          <label htmlFor={fromId} className="sr-only">
            From
          </label>
          <input id={fromId} type="date" value={value.from} max={value.to || undefined} onChange={(event) => onChange({ ...value, from: event.target.value })} className={input} />
          <span aria-hidden>to</span>
          <label htmlFor={toId} className="sr-only">
            To
          </label>
          <input id={toId} type="date" value={value.to} min={value.from || undefined} onChange={(event) => onChange({ ...value, to: event.target.value })} aria-invalid={problem ? true : undefined} className={cn(input, problem && "border-danger")} />
        </div>
      </div>
      {problem && (
        <p role="alert" className="mt-1.5 text-sm text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}

// --- Choosing an item ----------------------------------------------------------

/**
 * A search box that finds an inventory item by name or code. Shows the
 * chosen item with a button to change it.
 */
export function ItemPicker({ label, value, onPick, error, exclude = [], autoFocus, hideLabel }: { label: string; value: Item | undefined; onPick: (item: Item | undefined) => void; error?: string; exclude?: string[]; autoFocus?: boolean; hideLabel?: boolean }) {
  const id = useId();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Item[]>();
  const [cursor, setCursor] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const query = useDebounced(text, 200);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    listItems({ search: query, status: "active", pageSize: 12 }, controller.signal)
      .then((page) => {
        setResults(page.data);
        setCursor(0);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const options = (results ?? []).filter((item) => !exclude.includes(item.id));
  const pick = (item: Item) => {
    onPick(item);
    setText("");
    setOpen(false);
  };
  const labelNode = (
    <label htmlFor={id} className={hideLabel ? "sr-only" : "mb-1.5 block text-sm font-medium text-ink"}>
      {label}
    </label>
  );

  if (value) {
    return (
      <div>
        {labelNode}
        <div className={cn("flex h-11 items-center gap-2 rounded-control border bg-canvas/60 pl-3 pr-1", error ? "border-danger" : "border-line")}>
          <span className="min-w-0 flex-1 truncate text-[15px] text-ink">
            {value.name} <span className="text-muted">· {value.code}</span>
          </span>
          <button id={id} type="button" onClick={() => onPick(undefined)} aria-label={`Change item, now ${value.name}`} className="flex size-9 shrink-0 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
            <X aria-hidden className="size-4" />
          </button>
        </div>
        {error && <p className="mt-1.5 text-sm text-danger">{error}</p>}
      </div>
    );
  }
  return (
    <div ref={box} className="relative">
      {labelNode}
      <div className={cn("flex h-11 items-center gap-2 rounded-control border bg-surface px-3 focus-within:outline-2 focus-within:outline-offset-1", error ? "border-danger focus-within:outline-danger" : "border-line focus-within:border-brand focus-within:outline-brand")}>
        <Search aria-hidden className="size-4 shrink-0 text-muted" />
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-invalid={error ? true : undefined}
          autoFocus={autoFocus}
          autoComplete="off"
          value={text}
          placeholder="Search by name or code"
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setText(event.target.value);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setOpen(true);
              setCursor((at) => Math.min(at + 1, options.length - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setCursor((at) => Math.max(at - 1, 0));
            } else if (event.key === "Enter" && open && options[cursor]) {
              event.preventDefault();
              pick(options[cursor]);
            } else if (event.key === "Escape" && open) {
              event.stopPropagation();
              setOpen(false);
            }
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted/70"
        />
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted" />
      </div>
      {error && <p className="mt-1.5 text-sm text-danger">{error}</p>}
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-control border border-line bg-surface p-1 shadow-lg shadow-ink/10">
          {results === undefined ? (
            <li className="px-3 py-2.5">
              <Spinner label="Searching" />
            </li>
          ) : options.length === 0 ? (
            <li className="px-3 py-2.5 text-sm text-muted">{text.trim() ? "No item matches. Check the spelling, or add the item under Items." : "No items yet. Add them under Items."}</li>
          ) : (
            options.map((item, index) => (
              <li key={item.id} role="option" aria-selected={index === cursor}>
                <button type="button" onClick={() => pick(item)} onPointerEnter={() => setCursor(index)} className={cn("flex w-full items-center justify-between gap-3 rounded-control px-3 py-2 text-left text-sm", index === cursor ? "bg-brand-soft text-brand-strong" : "text-ink")}>
                  <span className="min-w-0 truncate font-medium">{item.name}</span>
                  <span className="shrink-0 text-xs text-muted">
                    {item.code} · {item.categoryName}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

/** A quantity box with the unit beside it. */
export function QuantityField({ label, value, onChange, unit, units, onUnit, error, hint, hideLabel, autoFocus, disabled }: { label: string; value: string; onChange: (value: string) => void; unit: string; units: UnitOption[]; onUnit?: (unit: string) => void; error?: string; hint?: string; hideLabel?: boolean; autoFocus?: boolean; disabled?: boolean }) {
  const id = useId();
  const unitLabel = units.find((option) => option.value === unit)?.label ?? unit;
  return (
    <div>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "mb-1.5 block text-sm font-medium text-ink"}>
        {label}
      </label>
      <div className={cn("flex h-11 items-stretch rounded-control border bg-surface focus-within:outline-2 focus-within:outline-offset-1", error ? "border-danger focus-within:outline-danger" : "border-line focus-within:border-brand focus-within:outline-brand", disabled && "opacity-60")}>
        <input id={id} inputMode="decimal" autoComplete="off" autoFocus={autoFocus} disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} placeholder="0" className="h-full min-w-0 flex-1 rounded-l-control bg-transparent px-3 text-right text-[15px] tabular-nums text-ink outline-none placeholder:text-muted/60" />
        {onUnit && units.length > 1 ? (
          <span className="relative flex border-l border-line">
            <select aria-label={`Unit of ${label.toLowerCase()}`} value={unit} disabled={disabled} onChange={(event) => onUnit(event.target.value)} className="h-full appearance-none rounded-r-control bg-canvas/60 pl-2.5 pr-7 text-sm text-ink outline-none">
              {units.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
          </span>
        ) : (
          <span className="flex items-center rounded-r-control border-l border-line bg-canvas/60 px-3 text-sm text-muted">{unitLabel}</span>
        )}
      </div>
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** A short message that something worked, shown above a list. */
export function Notice({ tone = "success", children, onClose }: { tone?: "success" | "warning" | "danger"; children: ReactNode; onClose?: () => void }) {
  const tones = { success: "border-success/25 bg-success-soft", warning: "border-warning/30 bg-warning-soft", danger: "border-danger/25 bg-danger-soft" };
  return (
    <div role="status" className={cn("mb-4 flex items-start justify-between gap-3 rounded-control border p-3 text-sm text-ink print:hidden", tones[tone])}>
      <div className="min-w-0">{children}</div>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Dismiss" className="-m-1 flex size-7 shrink-0 items-center justify-center rounded-control text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
          <X aria-hidden className="size-4" />
        </button>
      )}
    </div>
  );
}
