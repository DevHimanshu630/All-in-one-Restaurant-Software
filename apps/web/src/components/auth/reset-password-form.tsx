"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { Spinner } from "@/components/ui/spinner";
import { PasswordField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { checkResetToken, readFormError, resetPassword } from "@/lib/auth";
import { PASSWORD_MIN_LENGTH, passwordProblem } from "@/lib/validation";
import { AuthShell } from "./auth-shell";
import { primaryLink, StatusPanel } from "./status-panel";

type Phase = "checking" | "form" | "invalid" | "done";

const INVALID = "This reset link has expired or was already used. Request a new one.";

export function ResetPasswordForm() {
  const [token, setToken] = useState("");
  const [phase, setPhase] = useState<Phase>("checking");
  const [problem, setProblem] = useState(INVALID);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [submitting, setSubmitting] = useState(false);

  // Check the link as soon as the page opens, so nobody types a new password
  // into a form that cannot be submitted.
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("token") ?? "";
    const controller = new AbortController();
    Promise.resolve()
      .then(() => {
        if (!value) throw new ApiError(INVALID, 400, "RESET_LINK_INVALID");
        return checkResetToken(value);
      })
      .then(() => {
        setToken(value);
        setPhase("form");
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setProblem(e instanceof ApiError && e.status !== 400 ? e.message : INVALID);
        setPhase("invalid");
      });
    return () => controller.abort();
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const issue = passwordProblem(password);
    setError(issue);
    setAlert(undefined);
    if (issue) return;

    setSubmitting(true);
    try {
      await resetPassword(token, password);
      setPhase("done");
    } catch (e) {
      if (e instanceof ApiError && e.code === "RESET_LINK_INVALID") {
        setProblem(INVALID);
        setPhase("invalid");
        return;
      }
      const { fields, message, requestId } = readFormError(e);
      setError(fields.newPassword);
      if (message) setAlert({ message, requestId });
      setSubmitting(false);
    }
  }

  const footer = (
    <Link href="/login" className="font-medium text-brand hover:text-brand-strong hover:underline">
      Back to sign in
    </Link>
  );

  if (phase === "checking") {
    return (
      <AuthShell title="Choose a new password" subtitle="Checking your link." footer={footer}>
        <Spinner label="Checking the link" />
      </AuthShell>
    );
  }

  if (phase === "invalid") {
    return (
      <AuthShell title="Choose a new password" subtitle="This link cannot be used." footer={footer}>
        <StatusPanel
          tone="error"
          title="This link no longer works"
          action={
            <Link href="/forgot-password" className={primaryLink}>
              Request a new link
            </Link>
          }
        >
          <p>{problem}</p>
          <p>A link works once and for 60 minutes, and only the newest link is valid.</p>
        </StatusPanel>
      </AuthShell>
    );
  }

  if (phase === "done") {
    return (
      <AuthShell title="Password changed" subtitle="You can sign in now." footer={null}>
        <StatusPanel
          tone="success"
          title="Your new password is saved"
          action={
            <Link href="/login" className={primaryLink}>
              Sign in
            </Link>
          }
        >
          <p>You were signed out on all devices. Sign in with your new password.</p>
        </StatusPanel>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" subtitle="Pick something you have not used before." footer={footer}>
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {alert && <FormAlert {...alert} />}
        <PasswordField
          label="New password"
          name="newPassword"
          autoComplete="new-password"
          autoFocus
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={error}
        />
        <Button type="submit" size="lg" loading={submitting} className="w-full">
          {submitting ? "Saving" : "Save new password"}
        </Button>
      </form>
    </AuthShell>
  );
}
