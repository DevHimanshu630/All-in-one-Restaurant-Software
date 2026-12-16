"use client";

import { Card } from "@/components/ui/card";
import { ROLE_LABELS } from "@/lib/auth";
import { useSession } from "./session-provider";

/** Home screen for roles whose own screens (orders, kitchen) are not released yet. */
export function Welcome() {
  const { session } = useSession();
  return (
    <div className="mx-auto max-w-lg py-6">
      <h1 className="text-xl font-semibold text-ink">Welcome, {session.user.name}</h1>
      <p className="mt-1 text-sm text-muted">
        You are signed in to {session.tenant.name} as {ROLE_LABELS[session.user.role]}.
      </p>
      <Card className="mt-6">
        <p className="text-sm font-medium text-ink">Your screens are on the way</p>
        <p className="mt-1 text-sm text-muted">
          The screens for your role, such as orders and the kitchen display,
          will appear in the menu as they are released. Nothing else is needed
          from you now.
        </p>
      </Card>
    </div>
  );
}
