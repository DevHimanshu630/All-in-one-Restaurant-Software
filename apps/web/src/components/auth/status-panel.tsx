import { CircleCheck, CircleX, MailCheck } from "lucide-react";
import type { ReactNode } from "react";

const ICONS = {
  success: { icon: CircleCheck, className: "bg-success-soft text-success" },
  error: { icon: CircleX, className: "bg-danger-soft text-danger" },
  mail: { icon: MailCheck, className: "bg-brand-soft text-brand" },
};

/** A result shown in place of a form: done, failed, or "check your email". */
export function StatusPanel({
  tone,
  title,
  children,
  action,
}: {
  tone: keyof typeof ICONS;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  const { icon: Icon, className } = ICONS[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"}>
      <span className={`flex size-12 items-center justify-center rounded-full ${className}`}>
        <Icon aria-hidden className="size-6" />
      </span>
      <h2 className="mt-4 text-lg font-semibold text-ink">{title}</h2>
      <div className="mt-1.5 space-y-2 text-[15px] leading-relaxed text-muted">{children}</div>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export const primaryLink =
  "inline-flex h-11 w-full items-center justify-center rounded-control bg-brand px-5 text-[15px] font-medium text-on-brand hover:bg-brand-strong";
