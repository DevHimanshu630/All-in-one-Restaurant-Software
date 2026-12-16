"use client";

import type { ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { TENANT_NAV } from "@/components/layout/nav-items";
import { can } from "@/lib/auth";
import { EmailVerificationBanner } from "./email-verification-banner";
import { SessionProvider, useSession } from "./session-provider";
import { UserMenu } from "./user-menu";

function Shell({ children }: { children: ReactNode }) {
  const { session } = useSession();
  return (
    <AppShell
      title="RMS"
      navItems={TENANT_NAV.filter(
        (item) => !item.permission || can(session, item.permission),
      )}
      topBarStart={session.tenant.name}
      topBarEnd={<UserMenu />}
      banner={<EmailVerificationBanner />}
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
