"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { TextField } from "@/components/ui/text-field";
import { forgotPassword, readFormError } from "@/lib/auth";
import { emailProblem } from "@/lib/validation";
import { AuthShell } from "./auth-shell";
import { StatusPanel } from "./status-panel";

const link = "font-medium text-brand hover:text-brand-strong hover:underline";

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string>();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = emailProblem(email);
    setError(problem);
    setAlert(undefined);
    if (problem) return;

    setSubmitting(true);
    try {
      await forgotPassword(email);
      setSentTo(email.trim());
    } catch (e) {
      const { fields, message, requestId } = readFormError(e);
      setError(fields.email);
      if (message) setAlert({ message, requestId });
    } finally {
      setSubmitting(false);
    }
  }

  const footer = (
    <Link href="/login" className={link}>
      Back to sign in
    </Link>
  );

  if (sentTo) {
    return (
      <AuthShell title="Check your email" subtitle="One more step to get back in." footer={footer}>
        <StatusPanel tone="mail" title="We sent you a link">
          <p>
            If an account exists for <span className="font-medium text-ink">{sentTo}</span>, a link to
            choose a new password is on its way. It works for 60 minutes.
          </p>
          <p>Nothing after a few minutes? Check your spam folder, or try again.</p>
        </StatusPanel>
        <Button variant="secondary" size="lg" className="mt-6 w-full" onClick={() => setSentTo(undefined)}>
          Use a different email
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Forgot your password?"
      subtitle="Enter your email and we will send you a link to choose a new one."
      footer={footer}
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {alert && <FormAlert {...alert} />}
        <TextField
          label="Email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={error}
        />
        <Button type="submit" size="lg" loading={submitting} className="w-full">
          {submitting ? "Sending" : "Send reset link"}
        </Button>
        <p className="rounded-control bg-canvas p-3 text-sm text-muted ring-1 ring-line">
          Staff who sign in with a mobile number: ask your restaurant owner or
          manager for a new temporary password.
        </p>
      </form>
    </AuthShell>
  );
}
