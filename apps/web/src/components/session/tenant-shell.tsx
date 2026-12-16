"use client";

import type { ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { TENANT_NAV } from "@/components/layout/nav-items";
import { SessionProvider, useSession } from "./session-provider";
import { UserMenu } from "./user-menu";

function Shell({ children }: { children: ReactNode }) {
  const { session } = useSession();
  return (
    <AppShell
      title="RMS"
      navItems={TENANT_NAV}
      topBarStart={session.tenant.name}
      topBarEnd={<UserMenu />}
    >
      {children}
    </AppShell>
  );
}

export function TenantShell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <Shell>{children}</Shell>
    </SessionProvider>
  );
}
