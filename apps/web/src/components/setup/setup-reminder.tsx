"use client";

import { ArrowRight, ListChecks } from "lucide-react";
import Link from "next/link";
import { useSession } from "@/components/session/session-provider";
import { can } from "@/lib/auth";

/** Shown on the dashboard until the setup wizard is finished. */
export function SetupReminder() {
  const { session } = useSession();
  if (session.onboardingComplete || !can(session, "restaurant.manage")) return null;
  return (
    <section className="mb-4 flex flex-wrap items-center justify-between gap-4 rounded-card border border-brand/25 bg-brand-soft p-5">
      <div className="flex min-w-0 items-start gap-3.5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-surface text-brand-strong ring-1 ring-brand/20">
          <ListChecks aria-hidden className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink">Finish setting up {session.tenant.name}</h2>
          <p className="mt-0.5 text-sm text-muted">Three short steps: restaurant details, your first outlet, and how you bill. It continues where you stopped.</p>
        </div>
      </div>
      <Link href="/setup" className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong">
        Continue setup
        <ArrowRight aria-hidden className="size-4" />
      </Link>
    </section>
  );
}
