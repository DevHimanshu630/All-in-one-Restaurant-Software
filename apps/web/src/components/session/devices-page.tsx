"use client";

import { Monitor, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api-client";
import { type DeviceSession, endOtherSessions, endSession, isPhone, listSessions } from "@/lib/sessions";
import { formatDateTime } from "@/lib/staff";

type Load =
  | { phase: "loading" }
  | { phase: "loaded"; sessions: DeviceSession[] }
  | { phase: "failed"; message: string };

/** The devices the signed-in person is signed in on, with a way to sign each out. */
export function DevicesPage() {
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string>();
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string }>();

  useEffect(() => {
    const controller = new AbortController();
    listSessions(controller.signal)
      .then((sessions) => setLoad({ phase: "loaded", sessions }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ phase: "failed", message: error instanceof ApiError ? error.message : "Something went wrong." });
      });
    return () => controller.abort();
  }, [reload]);

  async function run(key: string, work: () => Promise<unknown>, success: string) {
    setBusy(key);
    setNotice(undefined);
    try {
      await work();
      setNotice({ tone: "success", text: success });
      setReload((n) => n + 1);
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof ApiError ? error.message : "Something went wrong. Please try again." });
    } finally {
      setBusy(undefined);
    }
  }

  const sessions = load.phase === "loaded" ? load.sessions : [];
  const others = sessions.filter((s) => !s.current);

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title="Signed-in devices"
          description="Where your account is signed in. Sign out any device you do not recognise or no longer use."
        />
        {others.length > 0 && (
          <Button
            variant="secondary"
            loading={busy === "others"}
            onClick={() => void run("others", endOtherSessions, "All your other devices are signed out.")}
          >
            Sign out all other devices
          </Button>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className={
            notice.tone === "success"
              ? "mb-4 rounded-control border border-success/25 bg-success-soft px-3 py-2.5 text-sm text-ink"
              : "mb-4 rounded-control border border-danger/25 bg-danger-soft px-3 py-2.5 text-sm text-ink"
          }
        >
          {notice.text}
        </div>
      )}

      <div className="rounded-card border border-line bg-surface">
        {load.phase === "loading" && (
          <ul aria-busy className="divide-y divide-line">
            {[0, 1].map((i) => (
              <li key={i} className="flex items-center gap-3 p-4">
                <span className="size-10 animate-pulse rounded-control bg-canvas" />
                <span className="flex-1 space-y-2">
                  <span className="block h-3.5 w-40 animate-pulse rounded bg-canvas" />
                  <span className="block h-3 w-56 animate-pulse rounded bg-canvas" />
                </span>
              </li>
            ))}
          </ul>
        )}

        {load.phase === "failed" && (
          <div role="alert" className="p-8 text-center">
            <p className="font-medium text-ink">Your devices could not be loaded</p>
            <p className="mt-1 text-sm text-muted">{load.message}</p>
            <Button variant="secondary" className="mt-4" onClick={() => setReload((n) => n + 1)}>
              Try again
            </Button>
          </div>
        )}

        {load.phase === "loaded" && (
          <ul className="divide-y divide-line">
            {sessions.map((session) => {
              const Icon = isPhone(session.device) ? Smartphone : Monitor;
              return (
                <li key={session.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-canvas text-muted ring-1 ring-line">
                      <Icon aria-hidden className="size-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                        {session.device}
                        {session.current && <Badge tone="success">This device</Badge>}
                      </p>
                      <p className="mt-0.5 text-sm text-muted">
                        {session.current ? "Active now" : `Last active ${formatDateTime(session.lastActiveAt)}`}
                      </p>
                      <p className="text-sm text-muted">
                        Signed in {formatDateTime(session.signedInAt)}
                        {session.ip ? ` · IP ${session.ip}` : ""}
                      </p>
                    </div>
                  </div>
                  {!session.current && (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="self-start sm:self-auto"
                      loading={busy === session.id}
                      aria-label={`Sign out ${session.device}`}
                      onClick={() => void run(session.id, () => endSession(session.id), `${session.device} is signed out.`)}
                    >
                      Sign out
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {load.phase === "loaded" && others.length === 0 && (
        <p className="mt-3 text-sm text-muted">You are signed in on this device only.</p>
      )}
      <p className="mt-3 text-sm text-muted">
        See a device you do not recognise? Sign it out, then change your
        password from the menu at the top right.
      </p>
    </div>
  );
}
