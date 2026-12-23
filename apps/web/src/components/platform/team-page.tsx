"use client";

import { Mail, Pencil, UserCheck, UserPlus, UserX } from "lucide-react";
import { type FormEvent, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { ActionMenu } from "@/components/ui/action-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { deactivateMember, inviteMember, listTeam, type Member, PLATFORM_ROLES, type PlatformRole, reactivateMember, roleLabel, sendMemberLink, updateMember } from "@/lib/platform";
import { formatDateTime } from "@/lib/staff";
import { NeedsPlatformPermission } from "./platform-shell";
import { Done, Failed, LoadingRows, messageOf, Panel, th, useLoad } from "./shared";

const STATUS: Record<Member["status"], { label: string; tone: "success" | "warning" | "neutral" }> = {
  active: { label: "Active", tone: "success" },
  invited: { label: "Invited", tone: "warning" },
  deactivated: { label: "Deactivated", tone: "neutral" },
};

function MemberDialog({ member, onClose, onDone }: { member?: Member; onClose: () => void; onDone: (message: string) => void }) {
  const [name, setName] = useState(member?.name ?? "");
  const [email, setEmail] = useState(member?.email ?? "");
  const [role, setRole] = useState<PlatformRole>(member?.role ?? "support");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (name.trim().length < 2) problems.name = "Enter the name.";
    if (!member && !/^\S+@\S+\.\S+$/.test(email.trim())) problems.email = "Enter a valid email address.";
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      if (member) {
        await updateMember(member.id, { name: name.trim(), role });
        onDone(`${name.trim()} is saved.`);
      } else {
        const created = await inviteMember({ name: name.trim(), email: email.trim(), role });
        onDone(`Invitation sent to ${created.email}. The link works for 48 hours.`);
      }
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      if (message) setAlert({ message, requestId });
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={member ? "Edit team member" : "Invite to the platform team"}
      description={member ? undefined : "They get an email with a link to choose their password."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="member-form" loading={busy}>
            {member ? "Save" : "Send invitation"}
          </Button>
        </>
      }
    >
      <form id="member-form" onSubmit={onSubmit} noValidate className="space-y-4">
        {alert && <FormAlert {...alert} />}
        <TextField label="Name" name="name" autoFocus value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        {member ? (
          <p className="text-sm text-muted">Email: {member.email}. To change it, deactivate this person and invite the new address.</p>
        ) : (
          <TextField label="Email" name="email" type="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        )}
        <SelectField label="Role" value={role} onChange={(e) => setRole(e.target.value as PlatformRole)} error={errors.role} hint={PLATFORM_ROLES.find((r) => r.value === role)?.does}>
          {PLATFORM_ROLES.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </SelectField>
      </form>
    </Dialog>
  );
}

function Team() {
  const { load, reload } = useLoad((signal) => listTeam(signal), []);
  const [dialog, setDialog] = useState<{ member?: Member }>();
  const [confirm, setConfirm] = useState<Member>();
  const [done, setDone] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<unknown>, message: string) => {
    setDone(undefined);
    setProblem(undefined);
    try {
      await work();
      setDone(message);
      reload();
    } catch (error) {
      setProblem(messageOf(error));
    }
  };

  const actions = (m: Member) => [
    { label: "Edit", icon: Pencil, onSelect: () => setDialog({ member: m }) },
    ...(m.status !== "deactivated"
      ? [
          {
            label: m.status === "invited" ? "Send invitation again" : "Send password link",
            icon: Mail,
            onSelect: () => void run(() => sendMemberLink(m.id), `A new link was emailed to ${m.email}.`),
          },
        ]
      : []),
    m.status === "deactivated"
      ? { label: "Reactivate", icon: UserCheck, onSelect: () => void run(() => reactivateMember(m.id), `${m.name} can sign in again.`) }
      : { label: "Deactivate", icon: UserX, danger: true, disabled: m.you, onSelect: () => setConfirm(m) },
  ];

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader title="Team" description="The people who may enter the platform area. They are separate from restaurant accounts." />
        <Button onClick={() => setDialog({})} className="shrink-0">
          <UserPlus aria-hidden className="mr-1.5 size-4" />
          Invite
        </Button>
      </div>

      {done && <Done>{done}</Done>}
      {problem && (
        <div className="mb-4">
          <FormAlert message={problem} />
        </div>
      )}

      <Panel>
        {load.phase === "loading" && <LoadingRows rows={3} />}
        {load.phase === "failed" && <Failed what="The team" message={load.message} onRetry={reload} />}
        {load.phase === "loaded" && (
          <>
            <table className="hidden w-full table-fixed text-left md:table">
              <colgroup>
                <col />
                <col className="w-[14%]" />
                <col className="w-[15%]" />
                <col className="w-[22%]" />
                <col className="w-14" />
              </colgroup>
              <thead>
                <tr className="border-b border-line">
                  <th scope="col" className={th}>Person</th>
                  <th scope="col" className={th}>Role</th>
                  <th scope="col" className={th}>Status</th>
                  <th scope="col" className={th}>Last sign-in</th>
                  <th scope="col" className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {load.data.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-ink">{m.name}</span>
                        {m.you && <Badge>You</Badge>}
                      </span>
                      <span className="block truncate text-sm text-muted">{m.email}</span>
                    </td>
                    <td className="px-4 py-3 text-sm text-ink">{roleLabel(m.role)}</td>
                    <td className="px-4 py-3"><Badge tone={STATUS[m.status].tone}>{STATUS[m.status].label}</Badge></td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-muted">{formatDateTime(m.lastSignInAt)}</td>
                    <td className="px-2 py-3 text-right"><ActionMenu label={`Actions for ${m.name}`} items={actions(m)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {load.data.map((m) => (
                <li key={m.id} className="flex items-start justify-between gap-3 p-4">
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium text-ink">{m.name}</span>
                      <Badge tone={STATUS[m.status].tone}>{STATUS[m.status].label}</Badge>
                    </span>
                    <span className="block truncate text-sm text-muted">{m.email}</span>
                    <span className="block text-sm text-muted">
                      {roleLabel(m.role)} · {m.lastSignInAt ? `Last sign-in ${formatDateTime(m.lastSignInAt)}` : "Has not signed in yet"}
                    </span>
                  </span>
                  <ActionMenu label={`Actions for ${m.name}`} items={actions(m)} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>

      <div className="mt-6 grid gap-3 md:grid-cols-3">
        {PLATFORM_ROLES.map((r) => (
          <div key={r.value} className="rounded-card border border-line bg-surface p-4">
            <p className="text-sm font-semibold text-ink">{r.label}</p>
            <p className="mt-1 text-sm text-muted">{r.does}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-sm text-muted">Everyone signs in with a password and a code sent to their email. The roles are fixed.</p>

      {dialog && (
        <MemberDialog
          member={dialog.member}
          onClose={() => setDialog(undefined)}
          onDone={(message) => {
            setDialog(undefined);
            setProblem(undefined);
            setDone(message);
            reload();
          }}
        />
      )}
      {confirm && (
        <Dialog
          open
          onClose={() => setConfirm(undefined)}
          title={`Deactivate ${confirm.name}?`}
          description="They are signed out now and cannot sign in. You can reactivate them later."
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(undefined)} disabled={busy}>
                Cancel
              </Button>
              <Button
                loading={busy}
                className="bg-danger hover:bg-danger/90"
                onClick={async () => {
                  setBusy(true);
                  await run(() => deactivateMember(confirm.id), `${confirm.name} is deactivated and signed out.`);
                  setBusy(false);
                  setConfirm(undefined);
                }}
              >
                Deactivate
              </Button>
            </>
          }
        />
      )}
    </>
  );
}

export function TeamPage() {
  return (
    <NeedsPlatformPermission permission="team.manage">
      <Team />
    </NeedsPlatformPermission>
  );
}
