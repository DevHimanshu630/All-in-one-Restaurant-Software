"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { fetchSession, logout, type Session, type SessionOutlet } from "@/lib/auth";

interface SessionContextValue {
  session: Session;
  /** Signs out on this device and opens the sign-in page. */
  signOut: () => Promise<void>;
  /** Reads the session again, for example after a password change. */
  refresh: () => Promise<Session | null>;
  /** The outlet the person is working at now; null when they have none. */
  outlet: SessionOutlet | null;
  /** Switches to another of the person's outlets. */
  setOutlet: (id: string) => void;
}

const OUTLET_KEY = "rms.outlet";

/** The outlet chosen on this device last time, if any. */
function rememberedOutlet(): string | null {
  try {
    return window.localStorage.getItem(OUTLET_KEY);
  } catch {
    return null;
  }
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider.");
  return value;
}

type State =
  | { phase: "loading" }
  | { phase: "ready"; session: Session }
  | { phase: "failed"; message: string; maintenance?: boolean };

const CHANGE_PASSWORD = "/change-password";

/**
 * Wraps every signed-in screen. It asks the API who is signed in; nobody
 * means a redirect to the sign-in page, and a user who still has a temporary
 * password is sent to choose their own. Screens inside it can rely on a
 * session being present. The API still checks every request: this only
 * decides what the browser shows.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<State>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [outletId, setOutletId] = useState<string | null>(() => (typeof window === "undefined" ? null : rememberedOutlet()));

  const setOutlet = useCallback((id: string) => {
    setOutletId(id);
    try {
      window.localStorage.setItem(OUTLET_KEY, id);
    } catch {
      // Private browsing: the choice lasts until the page is closed.
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchSession(controller.signal)
      .then((session) => {
        if (!session) {
          router.replace(`/login?next=${encodeURIComponent(pathname)}`);
        } else if (session.mustChangePassword && pathname !== CHANGE_PASSWORD) {
          router.replace(CHANGE_PASSWORD);
        } else {
          setState({ phase: "ready", session });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          phase: "failed",
          message:
            error instanceof ApiError
              ? error.message
              : "Something went wrong. Please try again.",
          // The platform team has closed RMS for a short while.
          maintenance: error instanceof ApiError && error.code === "MAINTENANCE",
        });
      });
    return () => controller.abort();
  }, [attempt, pathname, router]);

  // A page restored by the browser's Back button after sign-out must not
  // show the old screen: check the session again.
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
      await logout();
    } catch (error) {
      // Already signed out is fine; anything else should be seen.
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    setState({ phase: "loading" });
    router.replace("/login");
  }, [router]);

  const refresh = useCallback(async () => {
    const session = await fetchSession();
    if (session) setState({ phase: "ready", session });
    return session;
  }, []);

  if (state.phase === "ready") {
    const { outlets } = state.session;
    // The remembered outlet, unless the person no longer has it.
    const outlet = outlets.find((o) => o.id === outletId) ?? outlets[0] ?? null;
    return (
      <SessionContext.Provider value={{ session: state.session, signOut, refresh, outlet, setOutlet }}>
        {children}
      </SessionContext.Provider>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      {state.phase === "loading" ? (
        <Spinner label="Loading" />
      ) : (
        <div role="alert" className="max-w-sm text-center">
          <p className="font-medium text-ink">{state.maintenance ? "RMS is under maintenance" : "We could not load your account"}</p>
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
