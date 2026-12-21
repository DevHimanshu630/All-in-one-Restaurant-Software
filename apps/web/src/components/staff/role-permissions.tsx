"use client";

import { Check, Lock, Minus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SaveBar } from "@/components/ui/save-bar";
import { Spinner } from "@/components/ui/spinner";
import { ROLE_LABELS, type Role, readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { getRolePermissions, permissionChanges, resetRolePermissions, type RolePermissions, samePermissions, setRolePermissions } from "@/lib/roles";

const ROLE_HINTS: Record<Role, string> = {
  owner: "Always everything",
  manager: "Runs the outlet",
  cashier: "Bills and payments",
  waiter: "Takes orders",
  kitchen: "Cooks the food",
  storekeeper: "Keeps the stock",
};

function Roles() {
  const { session } = useSession();
  const owner = session.user.role === "owner";
  const [data, setData] = useState<RolePermissions>();
  const [failed, setFailed] = useState(false);
  const [role, setRole] = useState<Role>("manager");
  const [draft, setDraft] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string }>();
  const [confirming, setConfirming] = useState<"save" | "reset">();

  useEffect(() => {
    const controller = new AbortController();
    getRolePermissions(controller.signal)
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The permissions could not be loaded. Please reload the page.</p>
      </div>
    );
  }
  if (!data) return <Spinner label="Loading" />;

  const info = data.roles.find((r) => r.role === role)!;
  const current = draft ?? info.permissions;
  const dirty = !samePermissions(current, info.permissions);
  const editable = owner && info.editable;
  const labels = Object.fromEntries(data.groups.flatMap((group) => group.permissions.map((p) => [p.key, p.label])));
  const changes = permissionChanges(info.permissions, current, labels);

  const choose = (next: Role) => {
    setRole(next);
    setDraft(undefined);
    setNotice(undefined);
  };
  const toggle = (key: string) => {
    setNotice(undefined);
    setDraft(current.includes(key) ? current.filter((k) => k !== key) : [...current, key]);
  };
  async function apply(action: "save" | "reset") {
    setConfirming(undefined);
    setBusy(true);
    try {
      const saved = action === "save" ? await setRolePermissions(role, current) : await resetRolePermissions(role);
      setData(saved);
      setDraft(undefined);
      setNotice({ tone: "success", text: action === "save" ? `Saved. It applies to every ${ROLE_LABELS[role].toLowerCase()} from their next tap; nobody needs to sign in again.` : `${ROLE_LABELS[role]} is back to the built-in permissions.` });
    } catch (error) {
      setNotice({ tone: "danger", text: readFormError(error).message ?? "The permissions could not be saved." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div role="tablist" aria-label="Role" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        {data.roles.map((entry) => (
          <button
            key={entry.role}
            type="button"
            role="tab"
            aria-selected={role === entry.role}
            onClick={() => choose(entry.role)}
            className={cn("flex shrink-0 flex-col items-start rounded-card border px-4 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", role === entry.role ? "border-brand bg-brand-soft" : "border-line bg-surface hover:bg-canvas")}
          >
            <span className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              {ROLE_LABELS[entry.role]}
              {entry.changed && <span aria-label="changed from the built-in set" className="size-2 rounded-full bg-brand" />}
            </span>
            <span className="text-xs text-muted">
              {ROLE_HINTS[entry.role]} · {entry.permissions.length} on
            </span>
          </button>
        ))}
      </div>

      {notice && (
        <div role={notice.tone === "danger" ? "alert" : "status"} className={cn("mb-4 rounded-control border px-4 py-3 text-sm text-ink", notice.tone === "success" ? "border-success/25 bg-success-soft" : "border-danger/25 bg-danger-soft")}>
          {notice.text}
        </div>
      )}
      {!info.editable ? (
        <p className="mb-4 flex items-center gap-2 rounded-control border border-line bg-surface px-4 py-3 text-sm text-muted">
          <Lock aria-hidden className="size-4 shrink-0" />
          An owner can always do everything, so the owner can never be locked out.
        </p>
      ) : (
        !owner && (
          <p className="mb-4 flex items-center gap-2 rounded-control border border-line bg-surface px-4 py-3 text-sm text-muted">
            <Lock aria-hidden className="size-4 shrink-0" />
            You can see what each role may do. Only an owner can change it.
          </p>
        )
      )}

      <div className="space-y-4">
        {data.groups.map((group) => (
          <section key={group.name} aria-label={group.name} className="overflow-hidden rounded-card border border-line bg-surface">
            <h2 className="border-b border-line bg-canvas/60 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted">{group.name}</h2>
            <ul className="divide-y divide-line">
              {group.permissions.map((permission) => {
                const on = current.includes(permission.key);
                const locked = !editable || permission.ownerOnly;
                const wasOn = info.permissions.includes(permission.key);
                return (
                  <li key={permission.key}>
                    <label className={cn("flex items-start justify-between gap-4 px-5 py-3.5", locked ? "cursor-default" : "cursor-pointer hover:bg-canvas/40")}>
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-ink">
                          {permission.label}
                          {on !== wasOn && <Badge tone="warning">{on ? "Will be switched on" : "Will be switched off"}</Badge>}
                        </span>
                        <span className="mt-0.5 block text-sm text-muted">{permission.description}</span>
                      </span>
                      {locked ? (
                        <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full", on ? "bg-success-soft text-success" : "bg-canvas text-muted")} aria-label={on ? "Allowed" : "Not allowed"}>
                          {on ? <Check aria-hidden className="size-4" /> : <Minus aria-hidden className="size-4" />}
                        </span>
                      ) : (
                        <span className="relative mt-0.5 shrink-0">
                          <input type="checkbox" role="switch" checked={on} onChange={() => toggle(permission.key)} className="peer sr-only" />
                          <span className="block h-7 w-12 rounded-full bg-line transition-colors peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand" />
                          <span className="absolute left-0.5 top-0.5 size-6 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
                        </span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {editable && (dirty || info.changed) && (
        <SaveBar message={dirty ? `${changes.added.length + changes.removed.length} ${changes.added.length + changes.removed.length === 1 ? "change" : "changes"} for ${ROLE_LABELS[role]}, not saved yet` : `${ROLE_LABELS[role]} differs from the built-in permissions`}>
          {dirty ? (
            <Button variant="secondary" onClick={() => setDraft(undefined)}>
              Discard
            </Button>
          ) : (
            <Button variant="secondary" loading={busy} onClick={() => setConfirming("reset")}>
              Reset to built-in
            </Button>
          )}
          {dirty && (
            <Button loading={busy} onClick={() => setConfirming("save")}>
              Save changes
            </Button>
          )}
        </SaveBar>
      )}

      <Dialog
        open={!!confirming}
        onClose={() => setConfirming(undefined)}
        title={confirming === "reset" ? `Reset ${ROLE_LABELS[role]} to the built-in permissions?` : `Change what a ${ROLE_LABELS[role].toLowerCase()} may do?`}
        description={`It applies to every ${ROLE_LABELS[role].toLowerCase()} of your restaurant at once, and is written to the activity log.`}
        footer={
          <>
            <Button variant="secondary" size="lg" onClick={() => setConfirming(undefined)}>
              Cancel
            </Button>
            <Button size="lg" onClick={() => confirming && void apply(confirming)}>
              {confirming === "reset" ? "Reset" : "Save changes"}
            </Button>
          </>
        }
      >
        {confirming === "save" && (
          <div className="space-y-2 text-sm">
            {changes.added.length > 0 && (
              <p className="text-ink">
                <span className="font-semibold text-success">Switched on:</span> {changes.added.join(", ")}
              </p>
            )}
            {changes.removed.length > 0 && (
              <p className="text-ink">
                <span className="font-semibold text-danger">Switched off:</span> {changes.removed.join(", ")}
              </p>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}

export function RolePermissionsPage() {
  return (
    <RequirePermission permission="staff.manage">
      <div className="mx-auto max-w-4xl">
        <Link href="/staff" className="text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
          ← Staff
        </Link>
        <div className="mb-5 mt-2">
          <PageHeader title="Roles and permissions" description="What each role may do in your restaurant. Choose a role, then switch its permissions on or off." />
        </div>
        <Roles />
      </div>
    </RequirePermission>
  );
}
