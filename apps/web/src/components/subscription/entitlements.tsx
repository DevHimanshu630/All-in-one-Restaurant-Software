"use client";

import { CircleAlert, Info, Lock, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import type { NavItem } from "@/components/layout/nav-items";
import { useSession } from "@/components/session/session-provider";
import { can, homePath } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { type Entitlements, type FeatureKey, fetchEntitlements, getSubscription, type Subscription, subscriptionNotice } from "@/lib/subscription";

interface Value {
  /** Null while loading, or when it could not be read: nothing is hidden then. The server decides either way. */
  entitlements: Entitlements | null;
  /** Reads it again, for example right after a payment. */
  refresh: () => Promise<void>;
}
const Context = createContext<Value>({ entitlements: null, refresh: async () => undefined });
export const useEntitlements = () => useContext(Context);

/** Keeps what the restaurant's plan allows at hand for the menu, the banner and the screens. */
export function EntitlementsProvider({ children }: { children: ReactNode }) {
  const [entitlements, setEntitlements] = useState<Entitlements | null>(null);
  const refresh = useCallback(async () => {
    setEntitlements(await fetchEntitlements().catch(() => null));
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const load = () =>
      fetchEntitlements(controller.signal)
        .then(setEntitlements)
        .catch(() => undefined);
    void load();
    // A plan can change while a screen is left open all day.
    const timer = setInterval(() => void load(), 5 * 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);
  return <Context.Provider value={{ entitlements, refresh }}>{children}</Context.Provider>;
}

/** Which part of the product each menu entry belongs to. */
const FEATURE_OF: Record<string, FeatureKey> = {
  "/kitchen": "kitchen_display",
  "/inventory": "inventory",
  "/recipes": "recipes",
  "/purchasing": "purchasing",
};
export const FEATURE_NAMES: Record<FeatureKey, string> = {
  kitchen_display: "Kitchen screen",
  inventory: "Inventory",
  recipes: "Recipes and costing",
  purchasing: "Purchasing",
};

/** Menu entries for parts of the product the plan does not include lead to the upgrade page, marked with a lock. */
export function lockByPlan(items: NavItem[], entitlements: Entitlements | null): NavItem[] {
  if (!entitlements) return items;
  return items.map((item) => {
    const feature = item.href ? FEATURE_OF[item.href] : undefined;
    return feature && !entitlements.features[feature] ? { ...item, href: `/upgrade?feature=${feature}`, locked: true } : item;
  });
}

const LOOK = {
  info: { icon: Info, bar: "border-brand/25 bg-brand-soft", tint: "text-brand" },
  warning: { icon: TriangleAlert, bar: "border-warning/25 bg-warning-soft", tint: "text-warning" },
  danger: { icon: CircleAlert, bar: "border-danger/25 bg-danger-soft", tint: "text-danger" },
};

/** The one line about the subscription that everyone should see: trial ending, payment due, read-only. */
export function SubscriptionBanner() {
  const { session } = useSession();
  const { entitlements } = useEntitlements();
  const isOwner = can(session, "subscription.manage");
  const [details, setDetails] = useState<Subscription | null>(null);
  const status = entitlements?.status;

  // Only the owner may read the dates; staff get the notice without a countdown.
  useEffect(() => {
    if (!isOwner || !status || status === "active") return;
    const controller = new AbortController();
    getSubscription(controller.signal)
      .then(setDetails)
      .catch(() => undefined);
    return () => controller.abort();
  }, [isOwner, status]);

  if (!entitlements) return null;
  const notice = subscriptionNotice(entitlements, details, isOwner);
  if (!notice) return null;
  const { icon: Icon, bar, tint } = LOOK[notice.tone];
  return (
    <div role={notice.tone === "danger" ? "alert" : "status"} className={cn("flex flex-col gap-2 border-b px-4 py-2.5 text-sm text-ink sm:flex-row sm:items-center sm:justify-between lg:px-6", bar)}>
      <p className="flex items-start gap-2.5">
        <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tint)} />
        <span>{notice.text}</span>
      </p>
      {notice.action && (
        <Link href="/settings/subscription" className="inline-flex h-8 shrink-0 items-center justify-center rounded-control border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-canvas">
          {entitlements.status === "trial" ? "Choose a plan" : entitlements.status === "cancelled" ? "Subscribe again" : "Pay now"}
        </Link>
      )}
    </div>
  );
}

/** The part of the product a page belongs to, when it is one a plan can leave out. */
export function featureOfPath(pathname: string): FeatureKey | undefined {
  const root = Object.keys(FEATURE_OF).find((path) => pathname === path || pathname.startsWith(`${path}/`));
  return root ? FEATURE_OF[root] : undefined;
}

/** Shown in place of a screen the plan does not include: what it is, and who can add it. */
export function NotInPlan({ feature }: { feature: FeatureKey | null }) {
  const { session } = useSession();
  const { entitlements } = useEntitlements();
  const name = feature && feature in FEATURE_NAMES ? FEATURE_NAMES[feature] : "This part of RMS";
  const isOwner = can(session, "subscription.manage");
  // The plan changed since the link was made: the part is open now.
  const open = feature && entitlements?.features[feature];
  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-canvas text-muted ring-1 ring-line">
        <Lock aria-hidden className="size-5" />
      </span>
      <h1 className="mt-4 text-lg font-semibold text-ink">{open ? `${name} is part of your plan` : `${name} is not in your plan`}</h1>
      <p className="mt-1.5 text-sm text-muted">
        {open
          ? "Open it from the menu."
          : isOwner
            ? `Your restaurant is on the ${entitlements?.plan.name ?? "current"} plan. Move to a plan that includes it and it opens at once. Anything you entered earlier is still there.`
            : `Your restaurant is on the ${entitlements?.plan.name ?? "current"} plan, which does not include it. Ask the owner to upgrade.`}
      </p>
      <Link
        href={!open && isOwner ? "/settings/subscription" : homePath(session)}
        className="mt-5 inline-flex h-10 items-center rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong"
      >
        {!open && isOwner ? "See the plans" : "Go to your home screen"}
      </Link>
    </div>
  );
}

/** Where a locked menu entry leads. */
export function UpgradePage() {
  const wanted = useSearchParams().get("feature");
  return <NotInPlan feature={wanted && wanted in FEATURE_NAMES ? (wanted as FeatureKey) : null} />;
}
