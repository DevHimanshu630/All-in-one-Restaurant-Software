"use client";

import { Activity, Armchair, BadgeIndianRupee, BookOpen, ChartColumn, ChefHat, CircleSlash, ClipboardList, CookingPot, CreditCard, History, Layers, LayoutDashboard, Lock, Megaphone, Menu, MessageSquareText, Package, Plug, Receipt, ScrollText, Server, Settings, ShoppingCart, Store, type LucideIcon, UserCog, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useState } from "react";
import { cn } from "@/lib/cn";
import type { NavIcon, NavItem } from "./nav-items";

const ICONS: Record<NavIcon, LucideIcon> = {
  dashboard: LayoutDashboard,
  pos: Receipt,
  orders: ClipboardList,
  kitchen: ChefHat,
  tables: Armchair,
  menu: BookOpen,
  inventory: Package,
  recipes: CookingPot,
  purchasing: ShoppingCart,
  reports: ChartColumn,
  settings: Settings,
  restaurants: Store,
  subscriptions: CreditCard,
  system: Server,
  staff: Users,
  activity: History,
  availability: CircleSlash,
  team: UserCog,
  announcements: Megaphone,
  audit: ScrollText,
  usage: ChartColumn,
  health: Activity,
  plans: Layers,
  revenue: BadgeIndianRupee,
  connections: Plug,
  messages: MessageSquareText,
};

function Nav({
  items,
  pathname,
  onNavigate,
}: {
  items: NavItem[];
  pathname: string;
  onNavigate: () => void;
}) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-1 p-3">
      {items.map((item) => {
        const Icon = ICONS[item.icon];
        if (!item.href) {
          return (
            <span
              key={item.label}
              aria-disabled
              className="flex h-10 items-center gap-3 rounded-control px-3 text-sm text-sidebar-text/60"
            >
              <Icon aria-hidden className="size-[18px] shrink-0 text-sidebar-icon/60" />
              <span className="flex-1 truncate">{item.label}</span>
              <span className="rounded-full border border-sidebar-line px-1.5 py-px text-[10px] uppercase tracking-wide text-sidebar-icon">
                Soon
              </span>
            </span>
          );
        }
        // "/settings/restaurant" must not light up for "/settings/subscription".
        const path = item.href.split("?")[0];
        const active = !item.locked && (pathname === path || pathname.startsWith(`${path}/`));
        return (
          <Link
            key={item.label}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-10 items-center gap-3 rounded-control px-3 text-sm transition-colors",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sidebar-active",
              active
                ? "bg-sidebar-active font-semibold text-sidebar-active-text"
                : "font-medium text-sidebar-text hover:bg-sidebar-hover",
            )}
          >
            <Icon
              aria-hidden
              className={cn(
                "size-[18px] shrink-0",
                active ? "text-sidebar-active-text" : "text-sidebar-icon",
              )}
            />
            <span className="flex-1 truncate">{item.label}</span>
            {item.locked && (
              <span title="Not in your plan" className="flex size-5 shrink-0 items-center justify-center rounded-full border border-sidebar-line text-sidebar-icon">
                <Lock aria-hidden className="size-3" />
                <span className="sr-only">Not in your plan</span>
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The frame around every signed-in screen: a navy sidebar that is always
 * visible on desktop and slides over the page on tablet and mobile, a top
 * bar, and the content area.
 */
export function AppShell({
  title,
  navItems,
  topBarStart,
  topBarEnd,
  banner,
  children,
}: {
  title: string;
  navItems: NavItem[];
  /** Shown in the top bar on the left, for example the restaurant name. */
  topBarStart?: ReactNode;
  /** Shown in the top bar on the right, for example the user menu. */
  topBarEnd?: ReactNode;
  /** A notice shown under the top bar on every page. */
  banner?: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="flex min-h-screen">
      {menuOpen && (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-ink/50 lg:hidden"
          onClick={() => setMenuOpen(false)}
        />
      )}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-sidebar transition-transform",
          "lg:sticky lg:top-0 lg:h-screen lg:translate-x-0",
          menuOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-sidebar-line bg-sidebar-logo px-5">
          <span className="text-base font-semibold tracking-tight text-sidebar-active-text">
            {title}
          </span>
          <button
            type="button"
            aria-label="Close menu"
            className="-mr-2 flex size-9 items-center justify-center rounded-control text-sidebar-icon hover:bg-sidebar-hover lg:hidden"
            onClick={() => setMenuOpen(false)}
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          <Nav
            items={navItems}
            pathname={pathname}
            onNavigate={() => setMenuOpen(false)}
          />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-surface px-3 lg:px-6">
          <button
            type="button"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className="flex size-10 items-center justify-center rounded-control text-ink hover:bg-canvas lg:hidden"
            onClick={() => setMenuOpen(true)}
          >
            <Menu aria-hidden className="size-5" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold text-ink">
            {topBarStart === undefined ? (
              <span className="truncate lg:hidden">{title}</span>
            ) : typeof topBarStart === "string" ? (
              <span className="truncate">{topBarStart}</span>
            ) : (
              topBarStart
            )}
          </div>
          {topBarEnd}
        </header>
        {banner}
        <main className="flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
