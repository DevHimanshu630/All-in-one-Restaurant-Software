"use client";

import { Check, Copy } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { TextField } from "@/components/ui/text-field";
import type { Role } from "@/lib/auth";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import {
  changeStaffRole,
  createStaff,
  deactivateStaff,
  formatMobile,
  ROLES,
  type Staff,
  type StaffWithPassword,
} from "@/lib/staff";
import { emailProblem, mobileProblem, nameProblem } from "@/lib/validation";

type RoleOption = (typeof ROLES)[number];

function RolePicker({
  roles,
  value,
  onChange,
  error,
}: {
  roles: RoleOption[];
  value: Role | "";
  onChange: (role: Role) => void;
  error?: string;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-ink">Role</legend>
      <div className="space-y-2">
        {roles.map((role) => {
          const selected = value === role.value;
          return (
            <label
              key={role.value}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-control border p-3 transition-colors",
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-brand",
                selected ? "border-brand bg-brand-soft" : "border-line hover:bg-canvas",
              )}
            >
              <input
                type="radio"
                name="role"
                value={role.value}
                checked={selected}
                onChange={() => onChange(role.value)}
                className="mt-0.5 size-4 accent-brand"
              />
              <span>
                <span className="block text-sm font-medium text-ink">{role.label}</span>
                <span className="block text-sm text-muted">{role.description}</span>
              </span>
            </label>
          );
        })}
      </div>
      {error && <p className="mt-1.5 text-sm text-danger">{error}</p>}
    </fieldset>
  );
}

export function AddStaffDialog({
  open,
  roles,
  onClose,
  onCreated,
}: {
  open: boolean;
  roles: RoleOption[];
  onClose: () => void;
  onCreated: (result: StaffWithPassword) => void;
}) {
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role | "">("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [saving, setSaving] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const hasMobile = mobile.trim() !== "";
    const hasEmail = email.trim() !== "";
    const problems: Record<string, string | undefined> = {
      name: nameProblem(name, "the person's name"),
      role: role ? undefined : "Choose a role.",
      mobile: hasMobile
        ? mobileProblem(mobile)
        : hasEmail
          ? undefined
          : "Enter a mobile number or an email. The person signs in with it.",
      email: hasEmail ? emailProblem(email) : undefined,
    };
    setErrors(problems);
    setAlert(undefined);
    if (Object.values(problems).some(Boolean) || !role) return;

    setSaving(true);
    try {
      onCreated(
        await createStaff({
          name,
          role,
          mobile: hasMobile ? mobile : undefined,
          email: hasEmail ? email : undefined,
        }),
      );
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      if (message) setAlert({ message, requestId });
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add staff"
      description="They get a temporary password and choose their own the first time they sign in."
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4 pb-5">
        {alert && <FormAlert {...alert} />}
        <TextField
          label="Name"
          name="name"
          autoComplete="off"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.name}
        />
        <TextField
          label="Mobile number"
          name="mobile"
          prefix="+91"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          value={mobile}
          onChange={(e) => setMobile(e.target.value)}
          error={errors.mobile}
        />
        <TextField
          label="Email"
          name="email"
          optional
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
        />
        <RolePicker roles={roles} value={role} onChange={setRole} error={errors.role} />
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {saving ? "Adding" : "Add staff"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Shows a temporary password once, with a copy button. */
export function TemporaryPasswordDialog({
  result,
  onClose,
}: {
  result: StaffWithPassword | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const staff = result?.staff;
  const signInWith = staff?.mobile ? formatMobile(staff.mobile) : (staff?.email ?? "");

  async function copy() {
    if (!result) return;
    await navigator.clipboard.writeText(result.temporaryPassword);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Dialog
      open={result !== null}
      onClose={onClose}
      title="Temporary password"
      description={staff ? `Give this to ${staff.name}. It is shown only once.` : undefined}
      footer={<Button onClick={onClose}>Done</Button>}
    >
      {result && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-control border border-line bg-canvas px-4 py-3">
            <code data-testid="temporary-password" className="font-mono text-xl font-semibold tracking-wider text-ink">
              {result.temporaryPassword}
            </code>
            <Button variant="secondary" size="sm" onClick={() => void copy()}>
              {copied ? <Check aria-hidden className="size-4 text-success" /> : <Copy aria-hidden className="size-4" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <dl className="text-sm">
            <div className="flex justify-between gap-4 py-1">
              <dt className="text-muted">Signs in with</dt>
              <dd className="font-medium text-ink">{signInWith}</dd>
            </div>
          </dl>
          <p className="text-sm text-muted">
            At first sign-in they must choose their own password. If they lose
            this one, give them a new temporary password from the staff list.
          </p>
        </div>
      )}
    </Dialog>
  );
}

export function ChangeRoleDialog({
  staff,
  roles,
  onClose,
  onChanged,
}: {
  staff: Staff | null;
  roles: RoleOption[];
  onClose: () => void;
  onChanged: (staff: Staff) => void;
}) {
  const [role, setRole] = useState<Role | "">("");
  const [alert, setAlert] = useState<string>();
  const [saving, setSaving] = useState(false);
  const selected = role || staff?.role || "";

  async function save() {
    if (!staff || !selected) return;
    setSaving(true);
    setAlert(undefined);
    try {
      onChanged(await changeStaffRole(staff.id, selected));
    } catch (error) {
      setAlert(readFormError(error).message ?? "The role could not be changed.");
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={staff !== null}
      onClose={onClose}
      title="Change role"
      description={staff ? `${staff.name} gets the new access on their next action.` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={saving} disabled={selected === staff?.role}>
            Save role
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {alert && <FormAlert message={alert} />}
        <RolePicker roles={roles} value={selected} onChange={setRole} />
      </div>
    </Dialog>
  );
}

export function DeactivateDialog({
  staff,
  onClose,
  onDeactivated,
}: {
  staff: Staff | null;
  onClose: () => void;
  onDeactivated: (staff: Staff) => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [alert, setAlert] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!staff) return;
    if (reason.trim().length < 3) {
      setError("Enter a reason.");
      return;
    }
    setSaving(true);
    setError(undefined);
    setAlert(undefined);
    try {
      onDeactivated(await deactivateStaff(staff.id, reason));
    } catch (e) {
      const { fields, message } = readFormError(e);
      setError(fields.reason);
      setAlert(message);
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={staff !== null}
      onClose={onClose}
      title={staff ? `Deactivate ${staff.name}?` : "Deactivate"}
      description="They are signed out at once and cannot sign in. Their past records stay, and you can reactivate them later."
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4 pb-5">
        {alert && <FormAlert message={alert} />}
        <TextField
          label="Reason"
          name="reason"
          autoFocus
          autoComplete="off"
          placeholder="For example: left the job"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          error={error}
        />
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
