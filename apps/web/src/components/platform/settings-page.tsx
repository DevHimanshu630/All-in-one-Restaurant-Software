"use client";

import { type FormEvent, type ReactNode, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { INDIAN_STATES } from "@/lib/india";
import { getSettings, type PlatformSettings, saveSetting } from "@/lib/platform";
import { NeedsPlatformPermission, usePlatform } from "./platform-shell";
import { Failed, Panel, useLoad } from "./shared";

type Key = keyof PlatformSettings;

/** One group of settings with its own Save button, so a mistake in one never blocks another. */
function Group<K extends Key>({
  settingKey,
  title,
  description,
  initial,
  editable,
  prepare,
  children,
}: {
  settingKey: K;
  title: string;
  description: string;
  initial: PlatformSettings[K];
  editable: boolean;
  /** Last check before sending; return field errors to stop. */
  prepare?: (value: PlatformSettings[K]) => Record<string, string>;
  children: (value: PlatformSettings[K], set: (patch: Partial<PlatformSettings[K]>) => void, errors: Record<string, string>, disabled: boolean) => ReactNode;
}) {
  const [saved, setSaved] = useState(initial);
  const [value, setValue] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const dirty = JSON.stringify(value) !== JSON.stringify(saved);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems = prepare?.(value) ?? {};
    setErrors(problems);
    setAlert(undefined);
    setDone(false);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      const stored = await saveSetting(settingKey, value);
      setSaved(stored);
      setValue(stored);
      setDone(true);
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      if (message) setAlert({ message, requestId });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel>
      <form onSubmit={onSubmit} noValidate>
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          <p className="mt-1 text-sm text-muted">{description}</p>
        </div>
        <div className="space-y-4 px-5 py-5">
          {alert && <FormAlert {...alert} />}
          {children(
            value,
            (patch) => {
              setValue((current) => ({ ...current, ...patch }));
              setDone(false);
            },
            errors,
            !editable || busy,
          )}
        </div>
        {editable && (
          <div className="flex items-center justify-end gap-3 border-t border-line bg-canvas/60 px-5 py-3">
            {done && !dirty && (
              <span role="status" className="text-sm text-success">
                Saved. In use within 10 seconds.
              </span>
            )}
            {dirty && (
              <Button variant="ghost" onClick={() => { setValue(saved); setErrors({}); }} disabled={busy}>
                Undo
              </Button>
            )}
            <Button type="submit" loading={busy} disabled={!dirty}>
              Save
            </Button>
          </div>
        )}
      </form>
    </Panel>
  );
}

function Settings() {
  const { can } = usePlatform();
  const editable = can("settings.manage");
  const { load, reload } = useLoad((signal) => getSettings(signal), []);

  return (
    <>
      <div className="mb-6">
        <PageHeader
          title="Settings"
          description={
            editable
              ? "Settings for the whole platform. A change is used without a restart and is kept in the audit log with the old value."
              : "Settings for the whole platform. Only a platform owner can change them."
          }
        />
      </div>

      {load.phase === "loading" && <div aria-busy aria-label="Loading" className="h-72 animate-pulse rounded-card border border-line bg-surface" />}
      {load.phase === "failed" && (
        <Panel>
          <Failed what="The settings" message={load.message} onRetry={reload} />
        </Panel>
      )}
      {load.phase === "loaded" && (
        <div className="max-w-3xl space-y-5">
          <Group
            settingKey="maintenance"
            title="Maintenance mode"
            description="While on, restaurants cannot use RMS and see your message. The platform area stays open so you can switch it off."
            initial={load.data.maintenance}
            editable={editable}
            prepare={(v): Record<string, string> => (v.on && v.message.trim().length < 10 ? { message: "Tell restaurants what is happening and when to come back." } : {})}
          >
            {(v, set, errors, disabled) => (
              <>
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={v.on}
                    disabled={disabled}
                    onChange={(e) => set({ on: e.target.checked })}
                    className="mt-0.5 size-5 rounded border-line accent-brand"
                  />
                  <span>
                    <span className="block text-sm font-medium text-ink">Close RMS to restaurants</span>
                    <span className="block text-sm text-muted">Takes effect within 10 seconds for everyone, signed in or not.</span>
                  </span>
                </label>
                {v.on && (
                  <p role="alert" className="rounded-control border border-warning/25 bg-warning-soft px-3 py-2.5 text-sm text-ink">
                    Saving this stops billing at every restaurant. Use it only for a short, announced window.
                  </p>
                )}
                <TextField
                  label="Message for restaurants"
                  maxLength={300}
                  disabled={disabled}
                  value={v.message}
                  onChange={(e) => set({ message: e.target.value })}
                  error={errors.message}
                  hint="For example: RMS is being updated and will be back at 3:00 am."
                />
              </>
            )}
          </Group>

          <Group
            settingKey="support"
            title="Support contact"
            description="Shown to restaurants wherever they are told to contact support, for example when an account is suspended."
            initial={load.data.support}
            editable={editable}
          >
            {(v, set, errors, disabled) => (
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Support email" type="email" optional disabled={disabled} value={v.email} onChange={(e) => set({ email: e.target.value })} error={errors.email} />
                <TextField label="Support phone" inputMode="tel" optional disabled={disabled} value={v.phone} onChange={(e) => set({ phone: e.target.value })} error={errors.phone} />
              </div>
            )}
          </Group>

          <Group
            settingKey="subscription"
            title="Subscriptions"
            description="The free trial, the grace period after a missed renewal, and the GST charged on RMS's own invoices."
            initial={load.data.subscription}
            editable={editable}
          >
            {(v, set, errors, disabled) => (
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label="Trial length (days)"
                  type="number"
                  min={0}
                  max={90}
                  disabled={disabled}
                  value={Number.isNaN(v.trialDays) ? "" : v.trialDays}
                  onChange={(e) => set({ trialDays: e.target.value === "" ? Number.NaN : Number(e.target.value) })}
                  error={errors.trialDays}
                  hint="0 to 90. With 0, a new restaurant must pay before it can start."
                />
                <TextField
                  label="Grace period (days)"
                  type="number"
                  min={0}
                  max={60}
                  disabled={disabled}
                  value={Number.isNaN(v.graceDays) ? "" : v.graceDays}
                  onChange={(e) => set({ graceDays: e.target.value === "" ? Number.NaN : Number(e.target.value) })}
                  error={errors.graceDays}
                  hint="0 to 60. Full use after a missed renewal, before RMS becomes read-only."
                />
                <TextField
                  label="Plan during the trial"
                  disabled={disabled}
                  autoCapitalize="none"
                  spellCheck={false}
                  value={v.trialPlanCode}
                  onChange={(e) => set({ trialPlanCode: e.target.value.toLowerCase() })}
                  error={errors.trialPlanCode}
                  hint="The code of a plan, as shown on the Plans screen."
                />
                <TextField
                  label="GST on subscriptions (%)"
                  type="number"
                  min={0}
                  max={28}
                  step="0.01"
                  disabled={disabled}
                  value={Number.isNaN(v.gstRateBps) ? "" : v.gstRateBps / 100}
                  onChange={(e) => set({ gstRateBps: e.target.value === "" ? Number.NaN : Math.round(Number(e.target.value) * 100) })}
                  error={errors.gstRateBps}
                />
                <TextField
                  label="SAC code on invoices"
                  inputMode="numeric"
                  maxLength={8}
                  disabled={disabled}
                  value={v.sac}
                  onChange={(e) => set({ sac: e.target.value.replace(/\D/g, "") })}
                  error={errors.sac}
                  hint="Confirm this with your accountant."
                />
                <label className="flex items-start gap-3 sm:col-span-2">
                  <input type="checkbox" checked={v.pricesIncludeGst} disabled={disabled} onChange={(e) => set({ pricesIncludeGst: e.target.checked })} className="mt-0.5 size-5 rounded border-line accent-brand" />
                  <span>
                    <span className="block text-sm font-medium text-ink">Plan prices already include GST</span>
                    <span className="block text-sm text-muted">Off: GST is added on top of the plan price. On: the GST is taken out of it.</span>
                  </span>
                </label>
              </div>
            )}
          </Group>

          <Group
            settingKey="billing"
            title="Billing identity"
            description="Your company as it appears on the invoices RMS sends to restaurants."
            initial={load.data.billing}
            editable={editable}
          >
            {(v, set, errors, disabled) => (
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Legal name" optional disabled={disabled} value={v.legalName} onChange={(e) => set({ legalName: e.target.value })} error={errors.legalName} className="sm:col-span-2" />
                <TextField label="GSTIN" optional disabled={disabled} value={v.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} error={errors.gstin} maxLength={15} hint="15 characters, for example 27AAPFU0939F1ZV" />
                <SelectField label="State" disabled={disabled} value={v.stateCode} onChange={(e) => set({ stateCode: e.target.value })} error={errors.stateCode}>
                  <option value="">Not chosen</option>
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name}
                    </option>
                  ))}
                </SelectField>
                <TextField label="Address line 1" optional disabled={disabled} value={v.addressLine1} onChange={(e) => set({ addressLine1: e.target.value })} error={errors.addressLine1} className="sm:col-span-2" />
                <TextField label="Address line 2" optional disabled={disabled} value={v.addressLine2} onChange={(e) => set({ addressLine2: e.target.value })} error={errors.addressLine2} className="sm:col-span-2" />
                <TextField label="City" optional disabled={disabled} value={v.city} onChange={(e) => set({ city: e.target.value })} error={errors.city} />
                <TextField label="PIN code" optional inputMode="numeric" maxLength={6} disabled={disabled} value={v.pinCode} onChange={(e) => set({ pinCode: e.target.value.replace(/\D/g, "") })} error={errors.pinCode} />
              </div>
            )}
          </Group>

          <p className="text-sm text-muted">
            Passwords and keys for outside services (the mail server, file storage) are not settings: they stay in the server&apos;s environment and are never shown on a screen.
          </p>
        </div>
      )}
    </>
  );
}

export function SettingsPage() {
  return (
    <NeedsPlatformPermission permission={["settings.view", "settings.manage"]}>
      <Settings />
    </NeedsPlatformPermission>
  );
}
