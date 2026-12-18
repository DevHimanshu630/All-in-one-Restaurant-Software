"use client";

import { KeyRound, LogOut, MoreHorizontal, Search, ShieldCheck, Store, UserCheck, UserPlus, UserX, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ApiError } from "@/lib/api-client";
import { ROLE_LABELS, type Session } from "@/lib/auth";
import { cn } from "@/lib/cn";
import {
  formatDateTime,
  staffOutletsText,
  formatMobile,
  listStaff,
  type Page,
  reactivateStaff,
  resetStaffPassword,
  signOutStaff,
  type Staff,
  staffActions,
  type StaffWithPassword,
} from "@/lib/staff";
import {
  AddStaffDialog,
  ChangeRoleDialog,
  OutletsDialog,
  DeactivateDialog,
  TemporaryPasswordDialog,
} from "./staff-dialogs";

type StatusFilter = "all" | "active" | "deactivated";
type StaffAction = "role" | "outlets" | "password" | "signout" | "deactivate" | "reactivate";

const FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "deactivated", label: "Deactivated" },
];

type Load =
  | { phase: "loading" }
  | { phase: "loaded"; page: Page<Staff> }
  | { phase: "failed"; message: string };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts.at(-1)![0] : "")).toUpperCase();
}

function Person({ staff, isSelf }: { staff: Staff; isSelf: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
          staff.status === "active" ? "bg-brand-soft text-brand-strong" : "bg-canvas text-muted",
        )}
      >
        {initials(staff.name)}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-ink">
          {staff.name}
          {isSelf && <span className="font-normal text-muted"> (you)</span>}
        </p>
        <p className="truncate text-sm text-muted">
          {staff.mobile ? formatMobile(staff.mobile) : staff.email}
        </p>
      </div>
    </div>
  );
}

function StatusBadge({ staff }: { staff: Staff }) {
  if (staff.status === "deactivated") return <Badge tone="danger">Deactivated</Badge>;
  if (staff.mustChangePassword) return <Badge tone="warning">Not signed in yet</Badge>;
  return <Badge tone="success">Active</Badge>;
}

function RowMenu({
  staff,
  session,
  onAction,
}: {
  staff: Staff;
  session: Session;
  onAction: (action: StaffAction, staff: Staff) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { canManage, reason } = staffActions(session, staff);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const items =
    staff.status === "active"
      ? ([
          { key: "role", label: "Change role", icon: ShieldCheck },
          ...(staff.role === "owner" ? [] : [{ key: "outlets", label: "Outlets", icon: Store } as const]),
          { key: "password", label: "New temporary password", icon: KeyRound },
          { key: "signout", label: "Sign out everywhere", icon: LogOut },
          { key: "deactivate", label: "Deactivate", icon: UserX, danger: true },
        ] as const)
      : ([{ key: "reactivate", label: "Reactivate", icon: UserCheck }] as const);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${staff.name}`}
        disabled={!canManage}
        title={reason}
        onClick={() => setOpen((v) => !v)}
        className="flex size-10 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
      >
        <MoreHorizontal aria-hidden className="size-5" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-11 z-20 w-60 rounded-card border border-line bg-surface p-1.5 shadow-lg shadow-ink/10">
          {items.map(({ key, label, icon: Icon, ...rest }) => (
            <button
              key={key}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onAction(key, staff);
              }}
              className={cn(
                "flex h-10 w-full items-center gap-2.5 rounded-control px-3 text-left text-sm hover:bg-canvas",
                "danger" in rest ? "text-danger" : "text-ink",
              )}
            >
              <Icon aria-hidden className={cn("size-4", "danger" in rest ? "text-danger" : "text-muted")} />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function StaffList() {
  const { session } = useSession();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [pageNumber, setPageNumber] = useState(1);
  const [reload, setReload] = useState(0);
  const [load, setLoad] = useState<Load>({ phase: "loading" });

  const [adding, setAdding] = useState(false);
  const [password, setPassword] = useState<StaffWithPassword | null>(null);
  const [roleFor, setRoleFor] = useState<Staff | null>(null);
  const [outletsFor, setOutletsFor] = useState<Staff | null>(null);
  const [deactivating, setDeactivating] = useState<Staff | null>(null);
  const [resetting, setResetting] = useState<Staff | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string }>();

  // Wait until typing pauses before searching.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPageNumber(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    listStaff({ page: pageNumber, q: query, status: status === "all" ? undefined : status }, controller.signal)
      .then((page) => setLoad({ phase: "loaded", page }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({
          phase: "failed",
          message: error instanceof ApiError ? error.message : "Something went wrong.",
        });
      });
    return () => controller.abort();
  }, [pageNumber, query, status, reload]);

  const refresh = () => setReload((n) => n + 1);
  const { assignableRoles } = staffActions(session, { id: "", role: "waiter" } as Staff);

  async function run(work: () => Promise<unknown>, success: string) {
    setBusy(true);
    setNotice(undefined);
    try {
      await work();
      setNotice({ tone: "success", text: success });
      refresh();
    } catch (error) {
      setNotice({
        tone: "danger",
        text: error instanceof ApiError ? error.message : "Something went wrong. Please try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  function onAction(action: StaffAction, staff: Staff) {
    setNotice(undefined);
    if (action === "role") setRoleFor(staff);
    if (action === "outlets") setOutletsFor(staff);
    if (action === "deactivate") setDeactivating(staff);
    if (action === "password") setResetting(staff);
    if (action === "signout") {
      void run(
        () => signOutStaff(staff.id),
        `${staff.name} is signed out on every device. They can sign in again with their password.`,
      );
    }
    if (action === "reactivate") {
      void run(() => reactivateStaff(staff.id), `${staff.name} can sign in again.`);
    }
  }

  const page = load.phase === "loaded" ? load.page : undefined;
  const filtered = query !== "" || status !== "all";

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title="Staff"
          description={session.user.role === "owner" ? "The people who can sign in to your restaurant, and what each may do." : "The people who work at your outlets, and what each may do."}
        />
        <div className="flex flex-wrap gap-2">
          <Link href="/staff/roles" className="flex h-10 items-center gap-1.5 rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
            <ShieldCheck aria-hidden className="size-4 text-muted" />
            Roles and permissions
          </Link>
          <Button onClick={() => setAdding(true)}>
            <UserPlus aria-hidden className="size-4" />
            Add staff
          </Button>
        </div>
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex h-10 w-full items-center gap-2 rounded-control border border-line bg-surface px-3 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand sm:max-w-xs">
          <Search aria-hidden className="size-4 shrink-0 text-muted" />
          <span className="sr-only">Search staff</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, mobile or email"
            className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted/70"
          />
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
              className={cn(
                "h-9 flex-1 rounded-[0.375rem] px-3 text-sm font-medium transition-colors sm:flex-none",
                status === filter.value ? "bg-sidebar text-white" : "text-muted hover:text-ink",
              )}
            >
              {filter.label}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={cn(
            "mb-4 rounded-control border px-3 py-2.5 text-sm text-ink",
            notice.tone === "success" ? "border-success/25 bg-success-soft" : "border-danger/25 bg-danger-soft",
          )}
        >
          {notice.text}
        </div>
      )}

      <div className="overflow-visible rounded-card border border-line bg-surface">
        {load.phase === "loading" && (
          <ul aria-busy className="divide-y divide-line">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex items-center gap-3 p-4">
                <span className="size-9 animate-pulse rounded-full bg-canvas" />
                <span className="flex-1 space-y-2">
                  <span className="block h-3.5 w-40 animate-pulse rounded bg-canvas" />
                  <span className="block h-3 w-28 animate-pulse rounded bg-canvas" />
                </span>
              </li>
            ))}
          </ul>
        )}

        {load.phase === "failed" && (
          <div role="alert" className="p-8 text-center">
            <p className="font-medium text-ink">The staff list could not be loaded</p>
            <p className="mt-1 text-sm text-muted">{load.message}</p>
            <Button variant="secondary" className="mt-4" onClick={refresh}>
              Try again
            </Button>
          </div>
        )}

        {page && page.data.length === 0 && (
          <div className="p-10 text-center">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-canvas text-muted">
              <Users aria-hidden className="size-5" />
            </span>
            <p className="mt-3 font-medium text-ink">{filtered ? "Nobody matches" : "No staff yet"}</p>
            <p className="mt-1 text-sm text-muted">
              {filtered ? "Try a different search or filter." : "Add your first staff member to give them their own sign-in."}
            </p>
          </div>
        )}

        {page && page.data.length > 0 && (
          <>
            {/* Table from tablet width up */}
            <table className="hidden w-full table-fixed text-left md:table">
              <colgroup>
                <col className="w-[34%]" />
                <col className="w-[22%]" />
                <col className="w-[17%]" />
                <col />
                <col className="w-14" />
              </colgroup>
              <thead>
                <tr className="border-b border-line text-xs font-medium uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-3 font-medium">Name</th>
                  <th scope="col" className="px-4 py-3 font-medium">Role</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 font-medium">Last sign-in</th>
                  <th scope="col" className="w-14 px-2 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {page.data.map((staff) => (
                  <tr key={staff.id} className={cn(staff.status === "deactivated" && "bg-canvas/50")}>
                    <td className="px-4 py-3"><Person staff={staff} isSelf={staff.id === session.user.id} /></td>
                    <td className="px-4 py-3 text-sm text-ink">
                      {ROLE_LABELS[staff.role]}
                      <span className={cn("block truncate text-xs", staff.role !== "owner" && staff.outletIds.length === 0 ? "text-warning" : "text-muted")} title={staffOutletsText(staff, session.outlets)}>
                        {staffOutletsText(staff, session.outlets)}
                      </span>
                    </td>
                    <td className="px-4 py-3"><StatusBadge staff={staff} /></td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-muted">{formatDateTime(staff.lastLoginAt)}</td>
                    <td className="px-2 py-2"><RowMenu staff={staff} session={session} onAction={onAction} /></td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Cards on phones */}
            <ul className="divide-y divide-line md:hidden">
              {page.data.map((staff) => (
                <li key={staff.id} className={cn("p-4", staff.status === "deactivated" && "bg-canvas/50")}>
                  <div className="flex items-start justify-between gap-2">
                    <Person staff={staff} isSelf={staff.id === session.user.id} />
                    <RowMenu staff={staff} session={session} onAction={onAction} />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 pl-12 text-sm">
                    <span className="font-medium text-ink">{ROLE_LABELS[staff.role]}</span>
                    <StatusBadge staff={staff} />
                    <span className={cn("basis-full", staff.role !== "owner" && staff.outletIds.length === 0 ? "text-warning" : "text-muted")}>{staffOutletsText(staff, session.outlets)}</span>
                    <span className="text-muted">Last sign-in: {formatDateTime(staff.lastLoginAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {page && page.meta.total > 0 && (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm text-muted">
          <span>
            {(page.meta.page - 1) * page.meta.pageSize + 1}–
            {Math.min(page.meta.page * page.meta.pageSize, page.meta.total)} of {page.meta.total}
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

      {adding && (
        <AddStaffDialog
          open
          roles={assignableRoles}
          outlets={session.outlets}
          onClose={() => setAdding(false)}
          onCreated={(result) => {
            setAdding(false);
            setPassword(result);
            refresh();
          }}
        />
      )}
      <TemporaryPasswordDialog result={password} onClose={() => setPassword(null)} />
      {roleFor && (
        <ChangeRoleDialog
          staff={roleFor}
          roles={assignableRoles}
          onClose={() => setRoleFor(null)}
          onChanged={(staff) => {
            setRoleFor(null);
            setNotice({ tone: "success", text: `${staff.name} is now ${ROLE_LABELS[staff.role]}.` });
            refresh();
          }}
        />
      )}
      {outletsFor && (
        <OutletsDialog
          staff={outletsFor}
          outlets={session.outlets}
          onClose={() => setOutletsFor(null)}
          onChanged={(staff) => {
            setOutletsFor(null);
            setNotice({ tone: "success", text: `${staff.name} now works at: ${staffOutletsText(staff, session.outlets)}.` });
            refresh();
          }}
        />
      )}
      {deactivating && (
        <DeactivateDialog
          staff={deactivating}
          onClose={() => setDeactivating(null)}
          onDeactivated={(staff) => {
            setDeactivating(null);
            setNotice({ tone: "success", text: `${staff.name} is deactivated and signed out.` });
            refresh();
          }}
        />
      )}
      <Dialog
        open={resetting !== null}
        onClose={() => setResetting(null)}
        title="Give a new temporary password?"
        description={
          resetting
            ? `${resetting.name} is signed out everywhere and must sign in with the new temporary password.`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setResetting(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              loading={busy}
              onClick={() => {
                const staff = resetting;
                if (!staff) return;
                void run(async () => {
                  const result = await resetStaffPassword(staff.id);
                  setResetting(null);
                  setPassword(result);
                }, `${staff.name} has a new temporary password.`);
              }}
            >
              Create password
            </Button>
          </>
        }
      />
    </>
  );
}

export function StaffPage() {
  return (
    <RequirePermission permission="staff.manage">
      <StaffList />
    </RequirePermission>
  );
}
