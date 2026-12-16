"use client";

import { useRouter } from "next/navigation";
import { Fragment, type ReactNode } from "react";

/**
 * Starts a screen with clean state each time someone navigates to it.
 *
 * Next.js keeps a page alive in the background after you leave it, so its
 * state (typed values, "Saving…", an error message) would still be there on
 * the next visit. That is wrong for forms: after adding one outlet, "Add
 * outlet" must open empty. The key changes on every link click or redirect,
 * which resets everything inside, and stays the same for the browser's Back
 * and Forward buttons, so going Back still shows what was there.
 *
 * Wrap the content of every page with it, in the page file.
 */
export function FreshOnVisit({ children }: { children: ReactNode }) {
  const { bfcacheId } = useRouter();
  return <Fragment key={bfcacheId}>{children}</Fragment>;
}
