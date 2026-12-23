"use client";

import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { primaryLink, StatusPanel } from "@/components/auth/status-panel";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { Spinner } from "@/components/ui/spinner";
import { PasswordField, TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { readFormError } from "@/lib/auth";
import { checkPasswordLink, fetchPlatformUser, platformLogin, platformVerify, setPlatformPassword } from "@/lib/platform";

/** The frame of the platform sign-in screens: plain and centred, clearly not the restaurant sign-in. */
function PlatformAuthShell({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <header className="flex h-14 items-center gap-2.5 bg-sidebar px-5">
        <span className="flex size-8 items-center justify-center rounded-control bg-sidebar-active text-sm font-bold text-white">R</span>
        <span className="text-lg font-semibold tracking-tight text-white">RMS Platform</span>
      </header>
      <main className="flex flex-1 items-center justify-center px-5 py-10">
        <div className="w-full max-w-[420px] rounded-card border border-line bg-surface p-6 sm:p-8">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          <p className="mt-1.5 text-[15px] text-muted">{subtitle}</p>
          <div className="mt-7">{children}</div>
        </div>
      </main>
      <p className="flex items-center justify-center gap-2 pb-6 text-sm text-muted">
        <ShieldCheck aria-hidden className="size-4" />
        For the RMS team only. Every action here is recorded.
      </p>
    </div>
  );
}

/** Only our own platform pages, so a crafted link cannot send someone elsewhere after sign-in. */
function nextPlatformPath(search: string): string {
  const next = new URLSearchParams(search).get("next");
  return next && /^\/platform\/[\w\-/]+$/.test(next) && !next.startsWith("/platform/login") ? next : "/platform/overview";
}

export function PlatformSignIn() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challengeId, setChallengeId] = useState<string>();
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);

  // Someone already signed in goes straight in.
  useEffect(() => {
    const controller = new AbortController();
    fetchPlatformUser(controller.signal)
      .then((user) => {
        if (user) router.replace(nextPlatformPath(window.location.search));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [router]);

  async function sendPassword(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (!email.trim()) problems.email = "Enter your email.";
    if (!password) problems.password = "Enter your password.";
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      const challenge = await platformLogin(email, password);
      setChallengeId(challenge.challengeId);
      setCode("");
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      if (message) setAlert({ message, requestId });
    } finally {
      setBusy(false);
    }
  }

  async function sendCode(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setErrors({ code: "Enter the 6 digits from the email." });
      return;
    }
    setErrors({});
    setAlert(undefined);
    setBusy(true);
    try {
      await platformVerify(challengeId!, code.trim());
      router.replace(nextPlatformPath(window.location.search));
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError && error.code === "CODE_EXPIRED") {
        // The code is spent: start again from the password.
        setChallengeId(undefined);
        setPassword("");
        setAlert({ message: error.message });
        return;
      }
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields.code ? fields : { code: message ?? "That code is not right." });
      if (requestId) setAlert({ message: message ?? "Something went wrong.", requestId });
    }
  }

  if (challengeId) {
    return (
      <PlatformAuthShell
        title="Enter the code"
        subtitle={
          <>
            We sent a 6-digit code to <span className="font-medium text-ink">{email.trim().toLowerCase()}</span>. It works for 10 minutes.
          </>
        }
      >
        <form onSubmit={sendCode} noValidate className="space-y-5">
          {alert && <FormAlert {...alert} />}
          <TextField
            label="Sign-in code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            error={errors.code}
          />
          <Button type="submit" size="lg" loading={busy} className="w-full">
            {busy ? "Checking" : "Finish signing in"}
          </Button>
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => {
              setChallengeId(undefined);
              setErrors({});
              setAlert(undefined);
            }}
          >
            Use a different account
          </Button>
        </form>
      </PlatformAuthShell>
    );
  }

  return (
    <PlatformAuthShell title="Platform sign in" subtitle="For the team that runs RMS. Restaurants sign in on the main page.">
      <form onSubmit={sendPassword} noValidate className="space-y-5">
        {alert && <FormAlert {...alert} />}
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
        />
        <PasswordField
          label="Password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
        />
        <Button type="submit" size="lg" loading={busy} className="w-full">
          {busy ? "Checking" : "Continue"}
        </Button>
        <p className="text-center text-sm text-muted">
          Forgot your password? Ask a platform owner to send you a new link.{" "}
          <Link href="/login" className="font-medium text-brand hover:text-brand-strong hover:underline">
            Restaurant sign in
          </Link>
        </p>
      </form>
    </PlatformAuthShell>
  );
}

type LinkState = { phase: "checking" } | { phase: "ok"; name: string; email: string } | { phase: "bad"; message: string } | { phase: "done" };

/** The page an invitation or reset link opens: choose a password. */
export function PlatformSetPassword() {
  const token = useRef("");
  const [state, setState] = useState<LinkState>({ phase: "checking" });
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("token") ?? "";
    // A reload has no token in the address any more: keep the one already read.
    if (value) token.current = value;
    // Take the secret out of the address bar and the browser history.
    window.history.replaceState(null, "", window.location.pathname);
    (token.current
      ? checkPasswordLink(token.current)
      : Promise.reject(new ApiError("This link is not complete. Open it again from the email.", 400, "LINK_EXPIRED"))
    )
      .then((who) => setState({ phase: "ok", ...who }))
      .catch((error: unknown) =>
        setState({ phase: "bad", message: error instanceof ApiError ? error.message : "Something went wrong. Please try again." }),
      );
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (password.length < 8) problems.password = "Use at least 8 characters.";
    if (again !== password) problems.again = "The two passwords are not the same.";
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      await setPlatformPassword(token.current, password);
      setState({ phase: "done" });
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      if (message) setAlert({ message, requestId });
      setBusy(false);
    }
  }

  if (state.phase === "checking")
    return (
      <PlatformAuthShell title="Choose your password" subtitle="Checking your link.">
        <Spinner label="Checking the link" />
      </PlatformAuthShell>
    );
  if (state.phase === "bad")
    return (
      <PlatformAuthShell title="Choose your password" subtitle="This link cannot be used.">
        <StatusPanel tone="error" title="The link does not work" action={<Link href="/platform/login" className={primaryLink}>Go to platform sign in</Link>}>
          <p>{state.message}</p>
        </StatusPanel>
      </PlatformAuthShell>
    );
  if (state.phase === "done")
    return (
      <PlatformAuthShell title="Password saved" subtitle="You can sign in now.">
        <StatusPanel tone="success" title="Your password is set" action={<Link href="/platform/login" className={primaryLink}>Sign in</Link>}>
          <p>Each time you sign in we also email you a 6-digit code.</p>
        </StatusPanel>
      </PlatformAuthShell>
    );

  return (
    <PlatformAuthShell
      title="Choose your password"
      subtitle={
        <>
          Hello {state.name}. This is the password for <span className="font-medium text-ink">{state.email}</span>.
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {alert && <FormAlert {...alert} />}
        <PasswordField
          label="New password"
          name="password"
          autoComplete="new-password"
          autoFocus
          hint="At least 8 characters. A few unrelated words work well."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
        />
        <PasswordField
          label="Type it again"
          name="again"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          error={errors.again}
        />
        <Button type="submit" size="lg" loading={busy} className="w-full">
          {busy ? "Saving" : "Save password"}
        </Button>
      </form>
    </PlatformAuthShell>
  );
}
