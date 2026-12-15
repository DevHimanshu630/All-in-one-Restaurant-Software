"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/api-client";

type Check = "up" | "down";

interface Health {
  status: "ok" | "error";
  checks: { database: Check; redis: Check };
}

type State =
  | { phase: "loading" }
  | { phase: "loaded"; health: Health }
  | { phase: "failed"; message: string; requestId?: string };

function isHealth(value: unknown): value is Health {
  return (
    typeof value === "object" &&
    value !== null &&
    "checks" in value &&
    typeof (value as Health).checks === "object"
  );
}

const SERVICES: { key: keyof Health["checks"]; label: string }[] = [
  { key: "database", label: "Database" },
  { key: "redis", label: "Cache (Redis)" },
];

/** Shows whether the API and the services behind it are working. */
export function ApiHealthCard() {
  const [state, setState] = useState<State>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<Health>("/health", { signal: controller.signal })
      .then((health) => setState({ phase: "loaded", health }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        // The API answers 503 with the same body when a service is down.
        if (error instanceof ApiError && isHealth(error.body)) {
          setState({ phase: "loaded", health: error.body });
        } else if (error instanceof ApiError) {
          setState({
            phase: "failed",
            message: error.message,
            requestId: error.requestId,
          });
        } else {
          setState({ phase: "failed", message: "Something went wrong." });
        }
      });
    return () => controller.abort();
  }, [attempt]);

  const retry = () => {
    setState({ phase: "loading" });
    setAttempt((n) => n + 1);
  };

  return (
    <Card>
      <CardHeader
        title="System status"
        description="Live check of the API and the services it depends on."
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={retry}
            disabled={state.phase === "loading"}
          >
            Check again
          </Button>
        }
      />

      {state.phase === "loading" && <Spinner label="Checking the API" />}

      {state.phase === "failed" && (
        <div role="alert" className="rounded-control bg-danger-soft p-3 text-sm">
          <p className="font-medium text-danger">API is not reachable</p>
          <p className="mt-1 text-ink">{state.message}</p>
          {state.requestId && (
            <p className="mt-1 font-mono text-xs text-muted">
              Request ID: {state.requestId}
            </p>
          )}
        </div>
      )}

      {state.phase === "loaded" && (
        <ul className="divide-y divide-line text-sm">
          <li className="flex items-center justify-between py-2.5">
            <span>API</span>
            <Badge tone="success">Up</Badge>
          </li>
          {SERVICES.map(({ key, label }) => {
            const up = state.health.checks[key] === "up";
            return (
              <li key={key} className="flex items-center justify-between py-2.5">
                <span>{label}</span>
                <Badge tone={up ? "success" : "danger"}>
                  {up ? "Up" : "Down"}
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
