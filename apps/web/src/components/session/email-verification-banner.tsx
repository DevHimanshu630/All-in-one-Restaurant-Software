"use client";

import { MailWarning } from "lucide-react";
import { useState } from "react";
import { ApiError } from "@/lib/api-client";
import { resendVerification } from "@/lib/auth";
import { useSession } from "./session-provider";

type State =
  | { phase: "idle" }
  | { phase: "sending" }
  | { phase: "sent" }
  | { phase: "failed"; message: string };

/** Shown above every page until the signed-in user confirms their email. */
export function EmailVerificationBanner() {
  const { session, refresh } = useSession();
  const [state, setState] = useState<State>({ phase: "idle" });

  if (session.emailVerified || !session.user.email) return null;

  async function send() {
    setState({ phase: "sending" });
    try {
      await resendVerification();
      setState({ phase: "sent" });
    } catch (error) {
      if (error instanceof ApiError && error.code === "ALREADY_VERIFIED") {
        // Confirmed in another tab: read the session again to hide the banner.
        await refresh();
        return;
      }
      setState({
        phase: "failed",
        message: error instanceof ApiError ? error.message : "The email could not be sent. Try again.",
      });
    }
  }

  return (
    <div
      role="status"
      className="flex flex-col gap-2 border-b border-warning/25 bg-warning-soft px-4 py-2.5 text-sm text-ink sm:flex-row sm:items-center sm:justify-between lg:px-6"
    >
      <p className="flex items-start gap-2">
        <MailWarning aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>
          {state.phase === "sent" ? (
            <>
              Sent. Open the link in the email to{" "}
              <span className="font-medium">{session.user.email}</span>.
            </>
          ) : state.phase === "failed" ? (
            state.message
          ) : (
            <>
              Confirm your email. We sent a link to{" "}
              <span className="font-medium">{session.user.email}</span>.
            </>
          )}
        </span>
      </p>
      {state.phase !== "sent" && (
        <button
          type="button"
          onClick={() => void send()}
          disabled={state.phase === "sending"}
          className="h-8 shrink-0 self-start rounded-control border border-warning/40 bg-surface px-3 text-sm font-medium text-ink hover:bg-canvas disabled:opacity-60 sm:self-auto"
        >
          {state.phase === "sending" ? "Sending" : "Send again"}
        </button>
      )}
    </div>
  );
}
