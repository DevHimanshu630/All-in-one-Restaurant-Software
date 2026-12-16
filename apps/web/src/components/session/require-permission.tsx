"use client";

import { Lock } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { can, homePath } from "@/lib/auth";
import { useSession } from "./session-provider";

/**
 * Shows a page only to users whose role includes the permission. Anyone else
 * who types the address sees "no access". The API enforces the same rule on
 * the data, so this is about showing the right screen, not about security.
 */
export function RequirePermission({
  permission,
  children,
}: {
  permission: string;
  children: ReactNode;
}) {
  const { session } = useSession();
  if (can(session, permission)) return <>{children}</>;

  return (
    <div className="mx-auto flex max-w-sm flex-col items-center py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-canvas text-muted ring-1 ring-line">
        <Lock aria-hidden className="size-5" />
      </span>
      <h1 className="mt-4 text-lg font-semibold text-ink">You do not have access to this page</h1>
      <p className="mt-1.5 text-sm text-muted">
        Your role does not include it. Ask the restaurant owner if you need it.
      </p>
      <Link
        href={homePath(session)}
        className="mt-5 inline-flex h-10 items-center rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong"
      >
        Go to your home screen
      </Link>
    </div>
  );
}
