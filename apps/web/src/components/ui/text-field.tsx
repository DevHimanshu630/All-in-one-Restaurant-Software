"use client";

import { Eye, EyeOff } from "lucide-react";
import { type InputHTMLAttributes, type ReactNode, useId, useState } from "react";
import { cn } from "@/lib/cn";

export interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  /** Shown under the field when there is no error. */
  hint?: string;
  error?: string;
  /** Marks the label "(optional)". Fields are required unless this is set. */
  optional?: boolean;
  /** Fixed text inside the field on the left, for example "+91". */
  prefix?: string;
  /** Control inside the field on the right, for example show/hide password. */
  trailing?: ReactNode;
}

/** A labelled input with hint and error text wired up for screen readers. */
export function TextField({
  label,
  hint,
  error,
  optional,
  prefix,
  trailing,
  className,
  ...props
}: TextFieldProps) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;

  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
        {optional && <span className="font-normal text-muted"> (optional)</span>}
      </label>
      <div
        className={cn(
          "flex h-11 items-center rounded-control border bg-surface transition-colors",
          "focus-within:outline-2 focus-within:outline-offset-1",
          error
            ? "border-danger focus-within:outline-danger"
            : "border-line hover:border-muted/60 focus-within:border-brand focus-within:outline-brand",
        )}
      >
        {prefix && (
          <span className="flex h-full items-center border-r border-line px-3 text-sm text-muted">
            {prefix}
          </span>
        )}
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="h-full min-w-0 flex-1 rounded-control bg-transparent px-3 text-[15px] text-ink outline-none placeholder:text-muted/70"
          {...props}
        />
        {trailing}
      </div>
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** A password input with a show/hide button. */
export function PasswordField(props: Omit<TextFieldProps, "type" | "trailing">) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <TextField
      {...props}
      type={visible ? "text" : "password"}
      trailing={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="mr-1 flex size-9 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Icon aria-hidden className="size-[18px]" />
        </button>
      }
    />
  );
}
