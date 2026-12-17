import type { ReactNode } from "react";

/**
 * One group of related fields on a settings screen: the title and
 * explanation on the left on wide screens, the fields on the right.
 */
export function FormSection({
  title,
  description,
  aside,
  children,
}: {
  title: string;
  description?: string;
  /** Shown under the description, for example a status and an action. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-4 rounded-card border border-line bg-surface p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-8 lg:p-6">
      <div>
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        {description && <p className="mt-1 text-sm leading-relaxed text-muted">{description}</p>}
        {aside && <div className="mt-3">{aside}</div>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

/** A choice between a few options, each with a line of explanation. */
export function ChoiceCards<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
  error,
}: {
  legend: string;
  name: string;
  options: { value: T; label: string; description: string }[];
  value: T | "";
  onChange: (value: T) => void;
  error?: string;
}) {
  return (
    <fieldset className="sm:col-span-2">
      <legend className="mb-1.5 text-sm font-medium text-ink">{legend}</legend>
      <div className="space-y-2">
        {options.map((option) => {
          const selected = value === option.value;
          return (
            <label
              key={option.value}
              className={
                "flex cursor-pointer items-start gap-3 rounded-control border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-brand " +
                (selected ? "border-brand bg-brand-soft" : "border-line hover:bg-canvas")
              }
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={selected}
                onChange={() => onChange(option.value)}
                className="mt-0.5 size-4 accent-brand"
              />
              <span>
                <span className="block text-sm font-medium text-ink">{option.label}</span>
                <span className="block text-sm text-muted">{option.description}</span>
              </span>
            </label>
          );
        })}
      </div>
      {error && <p className="mt-1.5 text-sm text-danger">{error}</p>}
    </fieldset>
  );
}

/** A choice of any number of options, each with a line of explanation. */
export function CheckCards<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
  error,
}: {
  legend: string;
  name: string;
  options: { value: T; label: string; description: string }[];
  value: T[];
  onChange: (value: T[]) => void;
  error?: string;
}) {
  return (
    <fieldset className="sm:col-span-2">
      <legend className="mb-1.5 text-sm font-medium text-ink">{legend}</legend>
      <div className="space-y-2">
        {options.map((option) => {
          const selected = value.includes(option.value);
          return (
            <label
              key={option.value}
              className={
                "flex cursor-pointer items-start gap-3 rounded-control border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-brand " +
                (selected ? "border-brand bg-brand-soft" : "border-line hover:bg-canvas")
              }
            >
              <input
                type="checkbox"
                name={name}
                value={option.value}
                checked={selected}
                onChange={() =>
                  onChange(selected ? value.filter((v) => v !== option.value) : options.map((o) => o.value).filter((v) => v === option.value || value.includes(v)))
                }
                className="mt-0.5 size-4 accent-brand"
              />
              <span>
                <span className="block text-sm font-medium text-ink">{option.label}</span>
                <span className="block text-sm text-muted">{option.description}</span>
              </span>
            </label>
          );
        })}
      </div>
      {error && <p className="mt-1.5 text-sm text-danger">{error}</p>}
    </fieldset>
  );
}
