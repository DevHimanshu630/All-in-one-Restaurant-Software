"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { useSession } from "@/components/session/session-provider";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { PasswordField } from "@/components/ui/text-field";
import { changePassword, homePath, readFormError } from "@/lib/auth";
import { PASSWORD_MIN_LENGTH, passwordProblem } from "@/lib/validation";
import { AuthShell } from "./auth-shell";

export function ChangePasswordForm() {
  const router = useRouter();
  const { session, refresh, signOut } = useSession();
  const forced = session.mustChangePassword;

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string | undefined> = {
      currentPassword: current ? undefined : `Enter your ${forced ? "temporary" : "current"} password.`,
      newPassword:
        passwordProblem(next) ??
        (next === current ? "Choose a password that is different from the current one." : undefined),
    };
    setErrors(problems);
    setAlert(undefined);
    if (Object.values(problems).some(Boolean)) return;

    setSubmitting(true);
    try {
      await changePassword(current, next);
      const updated = await refresh();
      router.replace(updated ? homePath(updated) : "/login");
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      if (message) setAlert({ message, requestId });
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title={forced ? "Choose your password" : "Change password"}
      subtitle={
        forced
          ? `Hello ${session.user.name}. You signed in with a temporary password. Choose your own to continue.`
          : "You will be signed out on your other devices."
      }
      footer={
        forced ? (
          <button
            type="button"
            onClick={() => void signOut()}
            className="font-medium text-brand hover:text-brand-strong hover:underline"
          >
            Sign out
          </button>
        ) : (
          <Link href={homePath(session)} className="font-medium text-brand hover:text-brand-strong hover:underline">
            Cancel and go back
          </Link>
        )
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {alert && <FormAlert {...alert} />}
        <PasswordField
          label={forced ? "Temporary password" : "Current password"}
          name="currentPassword"
          autoComplete="current-password"
          autoFocus
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          error={errors.currentPassword}
        />
        <PasswordField
          label="New password"
          name="newPassword"
          autoComplete="new-password"
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          error={errors.newPassword}
        />
        <Button type="submit" size="lg" loading={submitting} className="w-full">
          {submitting ? "Saving" : "Save password"}
        </Button>
      </form>
    </AuthShell>
  );
}
