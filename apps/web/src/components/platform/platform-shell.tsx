"use client";

import { LogOut } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { PLATFORM_NAV } from "@/components/layout/nav-items";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { fetchPlatformUser, platformLogout, type PlatformPermission, type PlatformUser, roleLabel } from "@/lib/platform";

interface PlatformContextValue {
  user: PlatformUser;
  can: (permission: PlatformPermission) => boolean;
  signOut: () => Promise<void>;
}
const PlatformContext = createContext<PlatformContextValue | null>(null);

export function usePlatform(): PlatformContextValue {
  const value = useContext(PlatformContext);
  if (!value) throw new Error("usePlatform must be used inside PlatformShell.");
  return value;
}

type State = { phase: "loading" } | { phase: "ready"; user: PlatformUser } | { phase: "failed"; message: string };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts.at(-1)![0] : "")).toUpperCase();
}

function UserMenu() {
  const { user, signOut } = usePlatform();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 items-center gap-2.5 rounded-control pl-1.5 pr-2.5 hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
      >
        <span className="flex size-8 items-center justify-center rounded-full bg-sidebar text-xs font-semibold text-white">
          {initials(user.name)}
        </span>
        <span className="hidden text-left leading-tight sm:block">
          <span className="block max-w-40 truncate text-sm font-medium text-ink">{user.name}</span>
          <span className="block text-xs text-muted">Platform {roleLabel(user.role).toLowerCase()}</span>
        </span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-12 z-30 w-64 rounded-card border border-line bg-surface p-1.5 shadow-lg shadow-ink/10">
          <div className="border-b border-line px-3 pb-2.5 pt-2">
            <p className="truncate text-sm font-medium text-ink">{user.name}</p>
            <p className="truncate text-xs text-muted">{user.email}</p>
          </div>
          <button
            type="button"
            role="menuitem"
            disabled={leaving}
            onClick={() => {
              setLeaving(true);
              void signOut();
            }}
            className="mt-1.5 flex h-10 w-full items-center gap-2.5 rounded-control px-3 text-sm text-ink hover:bg-canvas disabled:opacity-60"
          >
            <LogOut aria-hidden className="size-4 text-muted" />
            {leaving ? "Signing out" : "Sign out"}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Wraps every screen of the platform area. Nobody signed in to the platform
 * (a restaurant user included) is sent to the platform sign-in page. The API
 * checks every request itself: this only decides what the browser shows.
 */
export function PlatformShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // The sign-in pages are part of the area but are shown to people who are not signed in.
  if (OPEN_PAGES.includes(pathname)) return <>{children}</>;
  return <SignedInShell>{children}</SignedInShell>;
}

const OPEN_PAGES = ["/platform/login", "/platform/set-password"];

function SignedInShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<State>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchPlatformUser(controller.signal)
      .then((user) => {
        if (!user) router.replace(`/platform/login?next=${encodeURIComponent(pathname)}`);
        else setState({ phase: "ready", user });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ phase: "failed", message: error instanceof ApiError ? error.message : "Something went wrong. Please try again." });
      });
    return () => controller.abort();
  }, [attempt, pathname, router]);

  // A page restored by the Back button after sign-out must not show the old screen.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setState({ phase: "loading" });
        setAttempt((n) => n + 1);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const signOut = useCallback(async () => {
    try {
      await platformLogout();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    setState({ phase: "loading" });
    router.replace("/platform/login");
  }, [router]);

  if (state.phase !== "ready") {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        {state.phase === "loading" ? (
          <Spinner label="Loading" />
        ) : (
          <div role="alert" className="max-w-sm text-center">
            <p className="font-medium text-ink">The platform area could not be loaded</p>
            <p className="mt-1 text-sm text-muted">{state.message}</p>
            <Button
              className="mt-4"
              onClick={() => {
                setState({ phase: "loading" });
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </Button>
          </div>
        )}
      </div>
    );
  }

  const { user } = state;
  const can = (permission: PlatformPermission) => user.permissions.includes(permission);
  return (
    <PlatformContext.Provider value={{ user, can, signOut }}>
      <AppShell
        title="RMS Platform"
        navItems={PLATFORM_NAV.filter(
          (item) => !item.permission || [item.permission].flat().some((p) => can(p as PlatformPermission)),
        )}
        topBarStart={<span className="truncate">Platform administration</span>}
        topBarEnd={<UserMenu />}
      >
        {children}
      </AppShell>
    </PlatformContext.Provider>
  );
}

/** Shows its content only to a platform role that has the permission. */
export function NeedsPlatformPermission({
  permission,
  children,
}: {
  permission: PlatformPermission | PlatformPermission[];
  children: ReactNode;
}) {
  const { can, user } = usePlatform();
  if ([permission].flat().some(can)) return <>{children}</>;
  return (
    <div role="alert" className="mx-auto mt-16 max-w-sm text-center">
      <p className="font-medium text-ink">Your role cannot open this screen</p>
      <p className="mt-1 text-sm text-muted">
        You are signed in as platform {roleLabel(user.role).toLowerCase()}. Ask a platform owner if you need this.
      </p>
    </div>
  );
}
