"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { TENANT_NAV } from "@/components/layout/nav-items";
import { EntitlementsProvider, featureOfPath, lockByPlan, NotInPlan, SubscriptionBanner, useEntitlements } from "@/components/subscription/entitlements";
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
  const { entitlements } = useEntitlements();
  // A screen the plan does not include is replaced by an explanation, also when its address is typed.
  const feature = featureOfPath(usePathname());
  const closed = feature && entitlements?.features[feature] === false;
  return (
    <AppShell
      title="RMS"
      navItems={lockByPlan(
        TENANT_NAV.filter((item) => !item.permission || [item.permission].flat().some((permission) => can(session, permission))),
        entitlements,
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
          {/* The bell reads the stock, which a plan without inventory does not have. */}
          {entitlements?.features.inventory !== false && <StockAlerts />}
          {/* "Ready to serve" comes from the kitchen screen. */}
          {entitlements?.features.kitchen_display !== false && <ReadyAlerts />}
          <UserMenu />
        </>
      }
      banner={
        <>
          <PlatformNotices />
          <SubscriptionBanner />
          <EmailVerificationBanner />
          <NoOutletBanner />
        </>
      }
    >
      {closed ? <NotInPlan feature={feature} /> : children}
    </AppShell>
  );
}

export function TenantShell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <EntitlementsProvider>
        <Shell>{children}</Shell>
      </EntitlementsProvider>
    </SessionProvider>
  );
}
