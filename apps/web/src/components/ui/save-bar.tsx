import type { ReactNode } from "react";

/** The row of form buttons, kept in view at the bottom of a long form. */
export function SaveBar({ message, children }: { message?: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex flex-col gap-2 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:flex-row sm:items-center sm:justify-between sm:gap-3 lg:-mx-6 lg:px-6">
      {/* On phones the message collapses when empty, so the bar stays one row high. */}
      <div className="text-sm text-muted empty:hidden sm:min-h-5 sm:empty:block" role="status">
        {message}
      </div>
      {/* Side by side on every size; on phones the buttons share the width. */}
      <div className="flex gap-2 [&>*]:flex-1 sm:[&>*]:flex-none">{children}</div>
    </div>
  );
}
