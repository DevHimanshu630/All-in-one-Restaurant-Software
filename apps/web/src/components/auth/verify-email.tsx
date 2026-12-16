"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { verifyEmail } from "@/lib/auth";
import { AuthShell } from "./auth-shell";
import { primaryLink, StatusPanel } from "./status-panel";

type Phase = "checking" | "done" | "invalid" | "failed";

// React runs effects twice in development. The link works once, so remember
// the request per token and share its result.
const requests = new Map<string, Promise<void>>();

export function VerifyEmail() {
  const [phase, setPhase] = useState<Phase>("checking");

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token") ?? "";
    let active = true;
    const request = token
      ? (requests.get(token) ?? requests.set(token, verifyEmail(token)).get(token)!)
      : Promise.reject(new ApiError("Missing link", 400, "VERIFICATION_LINK_INVALID"));
    request
      .then(() => active && setPhase("done"))
      .catch((e: unknown) => {
        if (!active) return;
        setPhase(e instanceof ApiError && e.status === 400 ? "invalid" : "failed");
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <AuthShell title="Confirm your email" subtitle="This keeps your account in your hands." footer={null}>
      {phase === "checking" && <Spinner label="Confirming your email" />}

      {phase === "done" && (
        <StatusPanel
          tone="success"
          title="Your email is confirmed"
          action={
            <Link href="/dashboard" className={primaryLink}>
              Continue to RMS
            </Link>
          }
        >
          <p>Thank you. Password reset links and important notices will reach you at this address.</p>
        </StatusPanel>
      )}

      {phase === "invalid" && (
        <StatusPanel
          tone="error"
          title="This link no longer works"
          action={
            <Link href="/login" className={primaryLink}>
              Sign in to send a new link
            </Link>
          }
        >
          <p>It has expired or was already used. A link works once and for 48 hours, and only the newest one is valid.</p>
          <p>Sign in and use &quot;Send again&quot; in the banner at the top of the page.</p>
        </StatusPanel>
      )}

      {phase === "failed" && (
        <StatusPanel
          tone="error"
          title="We could not confirm your email"
          action={
            <button type="button" className={primaryLink} onClick={() => window.location.reload()}>
              Try again
            </button>
          }
        >
          <p>Something went wrong on our side. Your link is still valid.</p>
        </StatusPanel>
      )}
    </AuthShell>
  );
}
