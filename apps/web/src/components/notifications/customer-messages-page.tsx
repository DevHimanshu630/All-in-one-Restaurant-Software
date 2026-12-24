"use client";

import Link from "next/link";
import { type FormEvent, useId, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Failed, Panel, useLoad } from "@/components/platform/shared";
import { RequirePermission } from "@/components/session/require-permission";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { FormSection } from "@/components/ui/form-section";
import { SaveBar } from "@/components/ui/save-bar";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import {
  type Channel,
  CHANNELS,
  countMarks,
  getNotificationSettings,
  isEmail,
  type MessageTypeInfo,
  type NotificationSettings,
  placeRuleErrors,
  type Rule,
  ruleProblems,
  type Rules,
  rulesToSave,
  saveNotificationSettings,
  sendTestEmail,
} from "@/lib/notifications";

function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className={cn("relative inline-block shrink-0", disabled && "opacity-50")}>
      <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span className={cn("block h-7 w-12 rounded-full bg-line transition-colors peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand", disabled ? "cursor-not-allowed" : "cursor-pointer")} />
      <span className="pointer-events-none absolute left-0.5 top-0.5 size-6 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
    </label>
  );
}

function TextArea({ label, hint, error, value, onChange }: { label: string; hint?: string; error?: string; value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        maxLength={1000}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={cn(
          "min-h-24 w-full rounded-control border bg-surface px-3 py-2 text-[15px] text-ink focus:outline-2 focus:outline-offset-1",
          error ? "border-danger focus:outline-danger" : "border-line focus:border-brand focus:outline-brand",
        )}
      />
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1 break-words text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const GRID = "sm:grid sm:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_5.5rem] sm:items-center sm:gap-x-3";

function MessageRow({
  type,
  rules,
  channels,
  errors,
  onRule,
}: {
  type: MessageTypeInfo;
  rules: Rules;
  channels: NotificationSettings["channels"];
  errors: Record<string, string>;
  onRule: (channel: Channel, patch: Partial<Rule>) => void;
}) {
  const sms = rules.sms[type.key] ?? { on: false };
  const whatsapp = rules.whatsapp[type.key] ?? { on: false };
  const error = (channel: Channel, input: string) => errors[`rules.${channel}.${type.key}.${input}`];
  const marks = countMarks(sms.text ?? "");

  return (
    <li className="p-4 sm:px-5">
      <div className={GRID}>
        <div className="min-w-0">
          <h3 className="text-[15px] font-medium text-ink">{type.label}</h3>
          <p className="mt-0.5 text-sm text-muted">{type.when}</p>
        </div>
        {CHANNELS.map((channel) => {
          const on = Boolean(rules[channel.key][type.key]?.on);
          // One that is already on can always be switched off.
          const disabled = !channels[channel.key].ready && !on;
          return (
            <div key={channel.key} className="mt-3 flex items-center justify-between gap-3 sm:mt-0 sm:justify-center">
              <span className={cn("text-sm sm:hidden", disabled ? "text-muted" : "text-ink")}>
                {channel.label}
                {disabled && <span className="text-muted"> · not set up</span>}
              </span>
              <Switch label={`${type.label} by ${channel.label}`} checked={on} disabled={disabled} onChange={(value) => onRule(channel.key, { on: value })} />
            </div>
          );
        })}
      </div>

      {(sms.on || whatsapp.on) && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {sms.on && (
            <fieldset className="min-w-0 space-y-3 rounded-control bg-canvas p-3.5">
              <legend className="sr-only">SMS template for {type.label}</legend>
              <p className="text-sm font-medium text-ink">SMS template</p>
              <TextField
                label="DLT template ID"
                inputMode="numeric"
                maxLength={25}
                value={sms.templateId ?? ""}
                onChange={(e) => onRule("sms", { templateId: e.target.value.replace(/\D/g, "") })}
                error={error("sms", "templateId")}
                hint="The number the DLT portal gave this template."
              />
              <TextArea
                label="Registered template text"
                value={sms.text ?? ""}
                onChange={(value) => onRule("sms", { text: value })}
                error={error("sms", "text")}
                hint={`Paste it exactly as registered, with {#var#} ${type.values} times (now ${marks}). For example: ${type.smsExample}`}
              />
            </fieldset>
          )}
          {whatsapp.on && (
            <fieldset className="min-w-0 space-y-3 rounded-control bg-canvas p-3.5">
              <legend className="sr-only">WhatsApp template for {type.label}</legend>
              <p className="text-sm font-medium text-ink">WhatsApp template</p>
              <TextField
                label="Approved template name"
                maxLength={100}
                autoCapitalize="none"
                spellCheck={false}
                value={whatsapp.template ?? ""}
                onChange={(e) => onRule("whatsapp", { template: e.target.value })}
                error={error("whatsapp", "template")}
                hint={`As approved in WhatsApp Manager, for example order_ready. It must take ${type.values} values.`}
              />
              <TextField label="Language code" maxLength={10} autoCapitalize="none" spellCheck={false} value={whatsapp.language ?? ""} onChange={(e) => onRule("whatsapp", { language: e.target.value })} placeholder="en" hint="The language the template was approved in: en for English, hi for Hindi." optional />
            </fieldset>
          )}
        </div>
      )}
    </li>
  );
}

function TestEmail({ unsaved }: { unsaved: boolean }) {
  const [to, setTo] = useState("");
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSent(undefined);
    if (!isEmail(to)) return setError("Enter a valid email address.");
    setError(undefined);
    setBusy(true);
    try {
      await sendTestEmail(to.trim());
      setSent(to.trim());
    } catch (cause) {
      const { fields, message } = readFormError(cause);
      setError(fields.to ?? message ?? "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormSection title="Send a test email" description="See how an email from your restaurant looks in an inbox. It uses the sender name you last saved.">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-start">
        <TextField label="Send the test to" type="email" autoComplete="email" value={to} onChange={(e) => setTo(e.target.value)} error={error} className="min-w-0 flex-1" hint={unsaved ? "You have changes that are not saved yet." : undefined} />
        <Button type="submit" variant="secondary" loading={busy} className="h-11 sm:mt-[26px]">
          Send test email
        </Button>
      </form>
      {sent && (
        <p role="status" className="rounded-control border border-success/25 bg-success-soft px-3 py-2.5 text-sm text-ink sm:col-span-2">
          A test email is on its way to {sent}. If it does not arrive, see what happened under{" "}
          <Link href="/settings/connections" className="font-medium underline">
            Connections
          </Link>
          .
        </p>
      )}
    </FormSection>
  );
}

function SettingsForm({ initial }: { initial: NotificationSettings }) {
  const [saved, setSaved] = useState(initial);
  const [senderName, setSenderName] = useState(initial.senderName);
  const [replyTo, setReplyTo] = useState(initial.replyTo);
  const [rules, setRules] = useState<Rules>(initial.rules);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const { types, channels } = saved;
  const dirty = senderName !== saved.senderName || replyTo !== saved.replyTo || JSON.stringify(rulesToSave(rules, types)) !== JSON.stringify(rulesToSave(saved.rules, types));

  const onRule = (type: string) => (channel: Channel, patch: Partial<Rule>) => {
    setDone(false);
    setRules((current) => ({ ...current, [channel]: { ...current[channel], [type]: { ...(current[channel][type] ?? { on: false }), ...patch } } }));
  };

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (senderName.trim().length > 60) problems.senderName = "Use at most 60 characters.";
    if (replyTo.trim() && !isEmail(replyTo)) problems.replyTo = "Enter a valid email address.";
    for (const type of types)
      for (const channel of CHANNELS) {
        const rule = rules[channel.key][type.key];
        if (!rule) continue;
        for (const [input, message] of Object.entries(ruleProblems(channel.key, rule, type.values))) problems[`rules.${channel.key}.${type.key}.${input}`] = message;
      }
    setErrors(problems);
    setAlert(undefined);
    setDone(false);
    if (Object.keys(problems).length > 0) return setAlert({ message: "Check the marked fields." });
    setBusy(true);
    const sending = rulesToSave(rules, types);
    try {
      const next = await saveNotificationSettings({ senderName: senderName.trim(), replyTo: replyTo.trim(), rules: sending });
      setSaved(next);
      setSenderName(next.senderName);
      setReplyTo(next.replyTo);
      setRules(next.rules);
      setDone(true);
    } catch (error) {
      const placed = error instanceof ApiError ? placeRuleErrors(error.details, sending, types) : {};
      setErrors(placed);
      const { message, requestId } = readFormError(error);
      setAlert({ message: message ?? "Check the marked fields.", requestId });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {alert && <FormAlert {...alert} />}

        <section aria-labelledby="channels">
          <h2 id="channels" className="sr-only">
            Ways to reach customers
          </h2>
          <ul className="grid gap-3 md:grid-cols-3">
            {CHANNELS.map((channel) => {
              const state = channels[channel.key];
              return (
                <li key={channel.key} className="min-w-0 rounded-card border border-line bg-surface p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[15px] font-medium text-ink">{channel.label}</span>
                    <Badge tone={state.ready ? "success" : "neutral"}>{state.ready ? "Ready" : "Not set up"}</Badge>
                  </div>
                  <p className="mt-1.5 text-sm text-muted">{state.note}</p>
                  {!state.ready && (
                    <Link href="/settings/connections" className="mt-2 inline-block text-sm font-medium text-brand hover:underline">
                      Open Connections
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <section aria-labelledby="which-messages">
          <Panel>
            <div className="border-b border-line p-4 sm:px-5">
              <h2 id="which-messages" className="text-base font-semibold text-ink">
                Which messages are sent
              </h2>
              <p className="mt-1 text-sm text-muted">Switch on a message for each way you want customers to get it. A message that is off is never sent.</p>
            </div>
            <div aria-hidden className={cn("hidden border-b border-line px-5 py-2.5 text-xs font-medium uppercase tracking-wide text-muted", GRID)}>
              <span>Message</span>
              {CHANNELS.map((channel) => (
                <span key={channel.key} className="text-center">
                  {channel.label}
                </span>
              ))}
            </div>
            <ul className="divide-y divide-line">
              {types.map((type) => (
                <MessageRow key={type.key} type={type} rules={rules} channels={channels} errors={errors} onRule={onRule(type.key)} />
              ))}
            </ul>
          </Panel>
        </section>

        <FormSection title="Sender" description="The name customers see on an email from you, and where their reply goes.">
          <TextField
            label="Sender name"
            maxLength={60}
            value={senderName}
            onChange={(e) => {
              setDone(false);
              setSenderName(e.target.value);
            }}
            error={errors.senderName}
            hint="Usually the name of your restaurant."
          />
          <TextField
            label="Reply-to email"
            type="email"
            optional
            value={replyTo}
            onChange={(e) => {
              setDone(false);
              setReplyTo(e.target.value);
            }}
            error={errors.replyTo}
            hint="When a customer replies to an email, it comes here."
          />
        </FormSection>

        <SaveBar message={done ? "Saved." : dirty ? "You have changes that are not saved." : undefined}>
          <Button type="submit" loading={busy} disabled={!dirty}>
            Save changes
          </Button>
        </SaveBar>
      </form>

      <div className="mt-5">
        <TestEmail unsaved={dirty} />
      </div>
    </>
  );
}

function CustomerMessages() {
  const { load, reload } = useLoad((signal) => getNotificationSettings(signal), []);
  return (
    <>
      <div className="mb-6">
        <PageHeader title="Customer messages" description="Choose what your customers are told about their order and payment, and how: by email, SMS or WhatsApp." />
      </div>
      {load.phase === "loading" && <div aria-busy aria-label="Loading" className="h-64 animate-pulse rounded-card border border-line bg-surface" />}
      {load.phase === "failed" && (
        <Panel>
          <Failed what="Your message settings" message={load.message} onRetry={reload} />
        </Panel>
      )}
      {load.phase === "loaded" && <SettingsForm initial={load.data} />}
    </>
  );
}

export function CustomerMessagesPage() {
  return (
    <RequirePermission permission="integrations.view">
      <CustomerMessages />
    </RequirePermission>
  );
}
