"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { fetchSession, homePath, nextPath } from "@/lib/auth";

/** Sends someone who is already signed in straight to the app. */
export function useRedirectIfSignedIn(): void {
  const router = useRouter();
  useEffect(() => {
    const controller = new AbortController();
    fetchSession(controller.signal)
      .then((session) => {
        if (session) {
          router.replace(nextPath(window.location.search, homePath(session)));
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [router]);
}
