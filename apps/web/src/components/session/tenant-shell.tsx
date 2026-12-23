"use client";

import type { ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { TENANT_NAV } from "@/components/layout/nav-items";
import { can } from "@/lib/auth";
import { EmailVerificationBanner } from "./email-verification-banner";
import { NoOutletBanner, OutletSwitcher } from "./outlet-switcher";
import { PlatformNotices } from "./platform-notices";
import { ReadyAlerts } from "./ready-alerts";
import { SessionProvider, useSession } from "./session-provider";
import { StockAlerts } from "./stock-alerts";
import { UserMenu } from "./user-menu";

function Shell({ children }: { children: ReactNode }) {
  const { session } = useSession();
  return (
    <AppShell
      title="RMS"
      navItems={TENANT_NAV.filter(
        (item) => !item.permission || [item.permission].flat().some((permission) => can(session, permission)),
      )}
      topBarStart={
        <>
          {/* On a phone the outlet name is enough when there is a switcher. */}
          <span className={session.outlets.length > 1 ? "hidden truncate sm:block" : "truncate"}>{session.tenant.name}</span>
          <OutletSwitcher />
        </>
      }
      topBarEnd={
        <>
          <StockAlerts />
          <ReadyAlerts />
          <UserMenu />
        </>
      }
      banner={
        <>
          <PlatformNotices />
          <EmailVerificationBanner />
          <NoOutletBanner />
        </>
      }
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
