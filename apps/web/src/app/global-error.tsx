"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

// Shown when a page crashes so badly that the normal layout cannot render.
// It replaces the root layout, so it brings its own <html> and <body>.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          fontFamily: "system-ui, sans-serif",
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: 24,
        }}
      >
        <main style={{ maxWidth: 420 }}>
          <h1 style={{ fontSize: 20, margin: 0 }}>Something went wrong</h1>
          <p style={{ color: "#5f6873", lineHeight: 1.5 }}>
            The page could not be shown. Please try again. If it keeps
            happening, contact support
            {error.digest ? ` and quote this code: ${error.digest}` : ""}.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              height: 40,
              padding: "0 16px",
              borderRadius: 8,
              border: 0,
              background: "#c2410c",
              color: "#fff",
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
