"use client";

import { BookOpen, Clock, MapPin, MoreHorizontal, Pencil, Phone, Plus, Power, Search, SlidersHorizontal, Store } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { can, readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { formatPhone, stateName } from "@/lib/india";
import { activateOutlet, deactivateOutlet, GST_LABELS, listOutlets, type Outlet, outletPlace } from "@/lib/outlets";
import type { Page } from "@/lib/staff";

type StatusFilter = "all" | "active" | "inactive";
const FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

type Load = { phase: "loading" } | { phase: "loaded"; page: Page<Outlet> } | { phase: "failed"; message: string };

const addLink =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong";

function OutletMenu({ outlet, onToggle }: { outlet: Outlet; onToggle?: (outlet: Outlet) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const item = "flex h-10 w-full items-center gap-2.5 rounded-control px-3 text-left text-sm hover:bg-canvas";
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${outlet.name}`}
        onClick={() => setOpen((v) => !v)}
        className="flex size-10 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
      >
        <MoreHorizontal aria-hidden className="size-5" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-11 z-20 w-52 rounded-card border border-line bg-surface p-1.5 shadow-lg shadow-ink/10">
          <Link href={`/outlets/edit?id=${outlet.id}`} role="menuitem" className={cn(item, "text-ink")}>
            <Pencil aria-hidden className="size-4 text-muted" />
            Edit details
          </Link>
          <Link href={`/outlets/hours?id=${outlet.id}`} role="menuitem" className={cn(item, "text-ink")}>
            <Clock aria-hidden className="size-4 text-muted" />
            Opening hours
          </Link>
          <Link href={`/outlets/settings?id=${outlet.id}`} role="menuitem" className={cn(item, "text-ink")}>
            <SlidersHorizontal aria-hidden className="size-4 text-muted" />
            Settings
          </Link>
          <Link href={`/outlets/menu?id=${outlet.id}`} role="menuitem" className={cn(item, "text-ink")}>
            <BookOpen aria-hidden className="size-4 text-muted" />
            Menu
          </Link>
          {/* Closing and reopening an outlet is the owner's decision. */}
          {onToggle && <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onToggle(outlet);
            }}
            className={cn(item, outlet.status === "active" ? "text-danger" : "text-ink")}
          >
            <Power aria-hidden className={cn("size-4", outlet.status === "active" ? "text-danger" : "text-muted")} />
            {outlet.status === "active" ? "Deactivate" : "Reactivate"}
          </button>}
        </div>
      )}
    </div>
  );
}

function OutletCard({ outlet, onToggle }: { outlet: Outlet; onToggle?: (outlet: Outlet) => void }) {
  const place = outletPlace(outlet, stateName(outlet.state));
  const inactive = outlet.status === "inactive";
  return (
    <li className={cn("flex flex-col rounded-card border border-line bg-surface p-5", inactive && "bg-canvas/60")}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-control", inactive ? "bg-canvas text-muted ring-1 ring-line" : "bg-brand-soft text-brand-strong")}>
            <Store aria-hidden className="size-5" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-ink">
              <Link href={`/outlets/edit?id=${outlet.id}`} className="hover:underline">
                {outlet.name}
              </Link>
            </h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-muted">
              <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-xs text-ink ring-1 ring-line">{outlet.code}</span>
              <Badge tone={inactive ? "neutral" : "success"}>{inactive ? "Inactive" : "Active"}</Badge>
            </p>
          </div>
        </div>
        <OutletMenu outlet={outlet} onToggle={onToggle} />
      </div>

      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex gap-2">
          <dt><MapPin aria-hidden className="mt-0.5 size-4 text-muted" /><span className="sr-only">Location</span></dt>
          <dd className={place ? "text-ink" : "text-muted"}>{place || "No address yet"}</dd>
        </div>
        <div className="flex gap-2">
          <dt><Phone aria-hidden className="mt-0.5 size-4 text-muted" /><span className="sr-only">Phone</span></dt>
          <dd className={outlet.phone ? "text-ink" : "text-muted"}>{outlet.phone ? formatPhone(outlet.phone) : "No phone yet"}</dd>
        </div>
      </dl>

      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 text-sm">
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wide text-muted">GST</dt>
          <dd className="mt-0.5 truncate text-ink">{outlet.gstin ?? GST_LABELS[outlet.gstType]}</dd>
          {outlet.gstin && <dd className="text-xs text-muted">{GST_LABELS[outlet.gstType]}</dd>}
        </div>
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wide text-muted">FSSAI</dt>
          <dd className={cn("mt-0.5 truncate", outlet.fssaiNumber ? "text-ink" : "text-muted")}>{outlet.fssaiNumber ?? "Not added"}</dd>
        </div>
      </dl>

      {inactive && outlet.deactivationReason && (
        <p className="mt-4 rounded-control bg-canvas p-2.5 text-sm text-muted ring-1 ring-line">Deactivated: {outlet.deactivationReason}</p>
      )}
    </li>
  );
}

function DeactivateOutletDialog({ outlet, onClose, onDone }: { outlet: Outlet; onClose: () => void; onDone: (outlet: Outlet) => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [alert, setAlert] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (reason.trim().length < 3) return setError("Enter a reason.");
    setSaving(true);
    setError(undefined);
    setAlert(undefined);
    try {
      onDone(await deactivateOutlet(outlet.id, reason));
    } catch (e) {
      const { fields, message } = readFormError(e);
      setError(fields.reason);
      setAlert(message);
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Deactivate ${outlet.name}?`}
      description="No new orders or bills can be made at this outlet. Its past records stay, and you can reactivate it later."
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4 pb-5">
        {alert && <FormAlert message={alert} />}
        <TextField label="Reason" name="reason" autoFocus autoComplete="off" placeholder="For example: closed for renovation" value={reason} onChange={(e) => setReason(e.target.value)} error={error} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} className="bg-danger hover:bg-danger/90">
            Deactivate
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function OutletList() {
  // The top bar lists the active outlets, so it is read again when one is switched on or off.
  const { session, refresh: refreshSession } = useSession();
  // Adding, closing and reopening outlets is for owners; a manager works with the outlets they are given.
  const owner = can(session, "business.manage");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [pageNumber, setPageNumber] = useState(1);
  const [reload, setReload] = useState(0);
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  const [deactivating, setDeactivating] = useState<Outlet | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string }>();

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPageNumber(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    listOutlets({ page: pageNumber, q: query, status: status === "all" ? undefined : status }, controller.signal)
      .then((page) => setLoad({ phase: "loaded", page }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ phase: "failed", message: error instanceof ApiError ? error.message : "Something went wrong." });
      });
    return () => controller.abort();
  }, [pageNumber, query, status, reload]);

  async function onToggle(outlet: Outlet) {
    setNotice(undefined);
    if (outlet.status === "active") return setDeactivating(outlet);
    try {
      await activateOutlet(outlet.id);
      setNotice({ tone: "success", text: `${outlet.name} is active again.` });
      setReload((n) => n + 1);
      void refreshSession();
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof ApiError ? error.message : "Something went wrong. Please try again." });
    }
  }

  const page = load.phase === "loaded" ? load.page : undefined;
  const filtered = query !== "" || status !== "all";

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <PageHeader title="Outlets" description={owner ? "The branches of your restaurant. Each has its own address, tax details, opening hours, settings and staff." : "The outlets you work at. Open one to change its details, opening hours and settings."} />
        {owner && (
          <Link href="/outlets/edit" className={addLink}>
            <Plus aria-hidden className="size-4" />
            Add outlet
          </Link>
        )}
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex h-10 w-full items-center gap-2 rounded-control border border-line bg-surface px-3 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand sm:max-w-xs">
          <Search aria-hidden className="size-4 shrink-0 text-muted" />
          <span className="sr-only">Search outlets</span>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or code" className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted/70" />
        </label>
        <div role="group" aria-label="Filter by status" className="flex rounded-control border border-line bg-surface p-0.5">
          {FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              aria-pressed={status === filter.value}
              onClick={() => {
                setStatus(filter.value);
                setPageNumber(1);
              }}
              className={cn("h-9 flex-1 rounded-[0.375rem] px-3 text-sm font-medium transition-colors sm:flex-none", status === filter.value ? "bg-sidebar text-white" : "text-muted hover:text-ink")}
            >
              {filter.label}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div role="status" className={cn("mb-4 rounded-control border px-3 py-2.5 text-sm text-ink", notice.tone === "success" ? "border-success/25 bg-success-soft" : "border-danger/25 bg-danger-soft")}>
          {notice.text}
        </div>
      )}

      {load.phase === "loading" && (
        <ul aria-busy className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1].map((i) => (
            <li key={i} className="rounded-card border border-line bg-surface p-5">
              <span className="block h-10 w-10 animate-pulse rounded-control bg-canvas" />
              <span className="mt-4 block h-4 w-40 animate-pulse rounded bg-canvas" />
              <span className="mt-2 block h-3 w-56 animate-pulse rounded bg-canvas" />
            </li>
          ))}
        </ul>
      )}

      {load.phase === "failed" && (
        <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">The outlets could not be loaded</p>
          <p className="mt-1 text-sm text-muted">{load.message}</p>
          <Button variant="secondary" className="mt-4" onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}

      {page && page.data.length === 0 && (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-canvas text-muted">
            <Store aria-hidden className="size-5" />
          </span>
          <p className="mt-3 font-medium text-ink">{filtered ? "No outlet matches" : "No outlets yet"}</p>
          <p className="mt-1 text-sm text-muted">{filtered ? "Try a different search or filter." : owner ? "Add your first outlet to start." : "You are not assigned to an outlet yet. Ask the owner to assign you to one."}</p>
          {!filtered && owner && (
            <Link href="/outlets/edit" className={cn(addLink, "mt-4")}>
              <Plus aria-hidden className="size-4" />
              Add outlet
            </Link>
          )}
        </div>
      )}

      {page && page.data.length > 0 && (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {page.data.map((outlet) => (
            <OutletCard key={outlet.id} outlet={outlet} onToggle={owner ? (o) => void onToggle(o) : undefined} />
          ))}
        </ul>
      )}

      {page && page.meta.total > 0 && (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm text-muted">
          <span>
            {page.meta.total} outlet{page.meta.total === 1 ? "" : "s"}
          </span>
          {page.meta.totalPages > 1 && (
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" disabled={page.meta.page <= 1} onClick={() => setPageNumber((n) => n - 1)}>
                Previous
              </Button>
              <Button variant="secondary" size="sm" disabled={page.meta.page >= page.meta.totalPages} onClick={() => setPageNumber((n) => n + 1)}>
                Next
              </Button>
            </div>
          )}
        </div>
      )}

      {deactivating && (
        <DeactivateOutletDialog
          outlet={deactivating}
          onClose={() => setDeactivating(null)}
          onDone={(outlet) => {
            setDeactivating(null);
            setNotice({ tone: "success", text: `${outlet.name} is deactivated.` });
            setReload((n) => n + 1);
            void refreshSession();
          }}
        />
      )}
    </>
  );
}

export function OutletsPage() {
  return (
    <RequirePermission permission="restaurant.manage">
      <OutletList />
    </RequirePermission>
  );
}
