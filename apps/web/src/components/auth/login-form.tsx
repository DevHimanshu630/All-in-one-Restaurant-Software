"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { PasswordField, TextField } from "@/components/ui/text-field";
import { homePath, login, nextPath, readFormError } from "@/lib/auth";
import { AuthShell } from "./auth-shell";
import { useRedirectIfSignedIn } from "./use-redirect-if-signed-in";

export function LoginForm() {
  const router = useRouter();
  useRedirectIfSignedIn();

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (!identifier.trim()) problems.identifier = "Enter your email or mobile number.";
    if (!password) problems.password = "Enter your password.";
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) return;

    setSubmitting(true);
    try {
      const session = await login(identifier, password);
      router.replace(
        session.mustChangePassword
          ? "/change-password"
          : nextPath(window.location.search, homePath(session)),
      );
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      if (message) setAlert({ message, requestId });
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Sign in"
      subtitle="Welcome back. Enter your details to continue."
      footer={
        <>
          New to RMS?{" "}
          <Link href="/signup" className="font-medium text-brand hover:text-brand-strong hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {alert && <FormAlert {...alert} />}
        <TextField
          label="Email or mobile number"
          name="identifier"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          error={errors.identifier}
        />
        <PasswordField
          label="Password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
        />
        <div className="-mt-2 text-right">
          <Link
            href="/forgot-password"
            className="text-sm font-medium text-brand hover:text-brand-strong hover:underline"
          >
            Forgot password?
          </Link>
        </div>
        <Button type="submit" size="lg" loading={submitting} className="w-full">
          {submitting ? "Signing in" : "Sign in"}
        </Button>
      </form>
    </AuthShell>
  );
}
