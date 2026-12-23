"use client";

import { Megaphone, Pencil, Plus, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import {
  type Announcement,
  type AnnouncementLevel,
  cancelAnnouncement,
  createAnnouncement,
  LEVEL_LABELS,
  listAnnouncements,
  listRestaurants,
  listTemplates,
  resetTemplate,
  type RestaurantRow,
  saveTemplate,
  type Template,
  toLocalInput,
  updateAnnouncement,
} from "@/lib/platform";
import { formatDateTime } from "@/lib/staff";
import { NeedsPlatformPermission } from "./platform-shell";
import { control, Done, Empty, Failed, LoadingRows, messageOf, Panel, useLoad } from "./shared";

const STATE: Record<Announcement["state"], { label: string; tone: "success" | "warning" | "neutral" | "danger" }> = {
  live: { label: "Showing now", tone: "success" },
  scheduled: { label: "Scheduled", tone: "warning" },
  ended: { label: "Ended", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};
const textarea =
  "w-full rounded-control border border-line bg-surface px-3 py-2 text-[15px] text-ink focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand";

function RestaurantPicker({ chosen, onChange, error }: { chosen: { id: string; name: string }[]; onChange: (next: { id: string; name: string }[]) => void; error?: string }) {
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<RestaurantRow[]>([]);

  useEffect(() => {
    if (typed.trim().length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      listRestaurants({ page: 1, q: typed, pageSize: 8, sort: "name:asc" }, controller.signal)
        .then((page) => setFound(page.data))
        .catch(() => undefined);
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [typed]);

  const ids = new Set(chosen.map((c) => c.id));
  // Results belong to what is typed now; fewer than two letters shows none.
  const offered = typed.trim().length < 2 ? [] : found.filter((r) => !ids.has(r.id));
  return (
    <div>
      <label className="block text-sm font-medium text-ink">
        Restaurants
        <input
          type="search"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Type a restaurant name to add it"
          className={`${control} mt-1.5 w-full ${error ? "border-danger" : ""}`}
        />
      </label>
      {offered.length > 0 && (
        <ul className="mt-1.5 max-h-44 overflow-y-auto rounded-control border border-line">
          {offered.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => {
                    onChange([...chosen, { id: r.id, name: r.name }]);
                    setTyped("");
                  }}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm text-ink hover:bg-canvas"
                >
                  <span className="truncate">{r.name}</span>
                  <span className="shrink-0 text-muted">{r.city ?? ""}</span>
                </button>
              </li>
          ))}
        </ul>
      )}
      {chosen.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {chosen.map((c) => (
            <li key={c.id} className="flex items-center gap-1 rounded-full bg-canvas py-1 pl-3 pr-1 text-sm text-ink">
              <span className="max-w-48 truncate">{c.name}</span>
              <button
                type="button"
                aria-label={`Remove ${c.name}`}
                onClick={() => onChange(chosen.filter((x) => x.id !== c.id))}
                className="flex size-6 items-center justify-center rounded-full text-muted hover:bg-line hover:text-ink"
              >
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-1.5 text-sm text-danger">{error}</p>}
    </div>
  );
}

function AnnouncementDialog({ announcement, onClose, onDone }: { announcement?: Announcement; onClose: () => void; onDone: (message: string) => void }) {
  const [title, setTitle] = useState(announcement?.title ?? "");
  const [body, setBody] = useState(announcement?.body ?? "");
  const [level, setLevel] = useState<AnnouncementLevel>(announcement?.level ?? "info");
  const [audience, setAudience] = useState<"all" | "selected">(announcement?.audience ?? "all");
  const [restaurants, setRestaurants] = useState(announcement?.restaurants ?? []);
  const [startsAt, setStartsAt] = useState(() => toLocalInput(announcement?.startsAt ?? new Date().toISOString()));
  const [endsAt, setEndsAt] = useState(() => toLocalInput(announcement?.endsAt ?? new Date(Date.now() + 24 * 3_600_000).toISOString()));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (title.trim().length < 3) problems.title = "Enter a title.";
    if (body.trim().length < 3) problems.body = "Enter the message.";
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    if (Number.isNaN(start.getTime())) problems.startsAt = "Choose when it starts.";
    if (Number.isNaN(end.getTime())) problems.endsAt = "Choose when it ends.";
    else if (end <= start) problems.endsAt = "The end must be after the start.";
    else if (end <= new Date()) problems.endsAt = "The end is in the past: nobody would see it.";
    if (audience === "selected" && restaurants.length === 0) problems.restaurantIds = "Choose at least one restaurant.";
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    const input = {
      title: title.trim(),
      body: body.trim(),
      level,
      audience,
      restaurantIds: audience === "selected" ? restaurants.map((r) => r.id) : [],
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
    };
    try {
      if (announcement) await updateAnnouncement(announcement.id, input);
      else await createAnnouncement(input);
      onDone(start > new Date() ? `Scheduled. Restaurants see it from ${formatDateTime(input.startsAt)}.` : "Saved. Restaurants see it now.");
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      if (message) setAlert({ message, requestId });
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={announcement ? "Edit announcement" : "New announcement"}
      description="Shown as a banner at the top of RMS to everyone signed in at the restaurants you choose."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="announcement-form" loading={busy}>
            {announcement ? "Save" : "Publish"}
          </Button>
        </>
      }
    >
      <form id="announcement-form" onSubmit={onSubmit} noValidate className="space-y-4">
        {alert && <FormAlert {...alert} />}
        <TextField label="Title" maxLength={120} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} error={errors.title} />
        <div>
          <label className="block text-sm font-medium text-ink">
            Message
            <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} rows={3} aria-invalid={errors.body ? true : undefined} className={`${textarea} mt-1.5 ${errors.body ? "border-danger" : ""}`} />
          </label>
          {errors.body && <p className="mt-1.5 text-sm text-danger">{errors.body}</p>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="Kind" value={level} onChange={(e) => setLevel(e.target.value as AnnouncementLevel)}>
            {(Object.keys(LEVEL_LABELS) as AnnouncementLevel[]).map((l) => (
              <option key={l} value={l}>
                {LEVEL_LABELS[l]}
              </option>
            ))}
          </SelectField>
          <SelectField label="Who sees it" value={audience} onChange={(e) => setAudience(e.target.value as "all" | "selected")} hint="Sending to one plan comes with subscriptions.">
            <option value="all">Every restaurant</option>
            <option value="selected">Chosen restaurants</option>
          </SelectField>
        </div>
        {audience === "selected" && <RestaurantPicker chosen={restaurants} onChange={setRestaurants} error={errors.restaurantIds} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Starts" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} error={errors.startsAt} />
          <TextField label="Ends" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} error={errors.endsAt} hint="In this device's time." />
        </div>
      </form>
    </Dialog>
  );
}

function AnnouncementList() {
  const { load, reload } = useLoad((signal) => listAnnouncements(signal), []);
  const [dialog, setDialog] = useState<{ announcement?: Announcement }>();
  const [confirm, setConfirm] = useState<Announcement>();
  const [done, setDone] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-sm text-muted">In-app banners. Everyone signed in at the restaurant sees them, between the start and the end.</p>
        <Button onClick={() => setDialog({})} className="shrink-0">
          <Plus aria-hidden className="mr-1.5 size-4" />
          New
        </Button>
      </div>
      {done && <Done>{done}</Done>}
      {problem && (
        <div className="mb-4">
          <FormAlert message={problem} />
        </div>
      )}
      <Panel>
        {load.phase === "loading" && <LoadingRows rows={3} />}
        {load.phase === "failed" && <Failed what="The announcements" message={load.message} onRetry={reload} />}
        {load.phase === "loaded" && load.data.length === 0 && (
          <Empty icon={Megaphone} title="No announcements yet" text="Tell restaurants about planned maintenance or something new." action={<Button onClick={() => setDialog({})}>Write the first one</Button>} />
        )}
        {load.phase === "loaded" && load.data.length > 0 && (
          <ul className="divide-y divide-line">
            {load.data.map((a) => {
              const open = a.state === "live" || a.state === "scheduled";
              return (
                <li key={a.id} className={cn("flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between", !open && "opacity-70")}>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-ink">{a.title}</span>
                      <Badge tone={STATE[a.state].tone}>{STATE[a.state].label}</Badge>
                      {a.level !== "info" && <Badge tone={a.level === "critical" ? "danger" : "warning"}>{LEVEL_LABELS[a.level]}</Badge>}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-sm text-ink">{a.body}</p>
                    <p className="mt-1.5 text-sm text-muted">
                      {a.audience === "all" ? "Every restaurant" : a.restaurants.map((r) => r.name).join(", ") || "No restaurant left"} · {formatDateTime(a.startsAt)} to{" "}
                      {formatDateTime(a.endsAt)}
                      {a.createdBy ? ` · by ${a.createdBy}` : ""}
                    </p>
                  </div>
                  {open && (
                    <div className="flex shrink-0 gap-2">
                      <Button variant="secondary" size="sm" onClick={() => setDialog({ announcement: a })}>
                        <Pencil aria-hidden className="mr-1.5 size-3.5" />
                        Edit
                      </Button>
                      <Button variant="secondary" size="sm" className="text-danger" onClick={() => setConfirm(a)}>
                        {a.state === "live" ? "Take down" : "Cancel"}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      {dialog && (
        <AnnouncementDialog
          announcement={dialog.announcement}
          onClose={() => setDialog(undefined)}
          onDone={(message) => {
            setDialog(undefined);
            setProblem(undefined);
            setDone(message);
            reload();
          }}
        />
      )}
      {confirm && (
        <Dialog
          open
          onClose={() => setConfirm(undefined)}
          title={confirm.state === "live" ? "Take this announcement down?" : "Cancel this announcement?"}
          description={`“${confirm.title}” stops showing at once. It stays in this list as cancelled.`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(undefined)} disabled={busy}>
                Keep it
              </Button>
              <Button
                loading={busy}
                className="bg-danger hover:bg-danger/90"
                onClick={async () => {
                  setBusy(true);
                  setDone(undefined);
                  setProblem(undefined);
                  try {
                    await cancelAnnouncement(confirm.id);
                    setDone("The announcement is no longer shown.");
                    reload();
                  } catch (error) {
                    setProblem(messageOf(error));
                  }
                  setBusy(false);
                  setConfirm(undefined);
                }}
              >
                {confirm.state === "live" ? "Take down" : "Cancel announcement"}
              </Button>
            </>
          }
        />
      )}
    </>
  );
}

function TemplateEditor({ template, onSaved }: { template: Template; onSaved: (next: Template, message: string) => void }) {
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string>();
  const [busy, setBusy] = useState(false);
  const dirty = subject !== template.subject || body !== template.body;

  async function save(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setAlert(undefined);
    setBusy(true);
    try {
      onSaved(await saveTemplate(template.key, { subject, body }), `“${template.name}” is saved and used from the next message.`);
    } catch (error) {
      const { fields, message } = readFormError(error);
      setErrors(fields);
      if (message) setAlert(message);
    } finally {
      setBusy(false);
    }
  }
  async function reset() {
    setBusy(true);
    setAlert(undefined);
    try {
      const next = await resetTemplate(template.key);
      setSubject(next.subject);
      setBody(next.body);
      setErrors({});
      onSaved(next, `“${template.name}” is back to the built-in wording.`);
    } catch (error) {
      setAlert(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel>
      <form onSubmit={save} noValidate>
        <div className="border-b border-line px-5 py-4">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold text-ink">
            {template.name}
            {template.customised && <Badge>Changed by you</Badge>}
          </h2>
          <p className="mt-1 text-sm text-muted">{template.sentWhen} Sent by email.</p>
        </div>
        <div className="grid gap-5 px-5 py-5 lg:grid-cols-[1fr_260px]">
          <div className="space-y-4">
            {alert && <FormAlert message={alert} />}
            <TextField label="Subject" maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} error={errors.subject} />
            <div>
              <label className="block text-sm font-medium text-ink">
                Message
                <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={8} maxLength={4000} aria-invalid={errors.body ? true : undefined} className={`${textarea} mt-1.5 font-mono text-sm ${errors.body ? "border-danger" : ""}`} />
              </label>
              {errors.body ? <p className="mt-1.5 text-sm text-danger">{errors.body}</p> : <p className="mt-1.5 text-sm text-muted">Leave an empty line between paragraphs.</p>}
            </div>
          </div>
          <div>
            <p className="text-sm font-medium text-ink">Placeholders</p>
            <p className="mt-0.5 text-sm text-muted">Replaced with the real value when the message is sent.</p>
            <ul className="mt-3 space-y-2.5">
              {template.placeholders.map((p) => (
                <li key={p.name} className="text-sm">
                  <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[13px] text-ink">{`{{${p.name}}}`}</code>
                  {p.required && <span className="ml-1.5 text-xs font-medium text-warning">Required</span>}
                  <span className="mt-0.5 block text-muted">{p.meaning}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-line bg-canvas/60 px-5 py-3">
          {template.customised && (
            <Button variant="ghost" onClick={() => void reset()} disabled={busy}>
              Use built-in wording
            </Button>
          )}
          <Button type="submit" loading={busy} disabled={!dirty}>
            Save
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function Templates() {
  const { load, reload } = useLoad((signal) => listTemplates(signal), []);
  const [changed, setChanged] = useState<Record<string, Template>>({});
  const [done, setDone] = useState<string>();
  if (load.phase === "loading") return <Panel><LoadingRows rows={3} /></Panel>;
  if (load.phase === "failed") return <Panel><Failed what="The messages" message={load.message} onRetry={reload} /></Panel>;
  return (
    <>
      <p className="mb-4 text-sm text-muted">
        Messages RMS sends on its own. The messages about trials, renewals and failed payments join this list with subscriptions.
      </p>
      {done && <Done>{done}</Done>}
      <div className="space-y-5">
        {load.data.map((t) => {
          const current = changed[t.key] ?? t;
          return (
            <TemplateEditor
              key={`${t.key}:${current.subject}:${current.body}:${current.customised}`}
              template={current}
              onSaved={(next, message) => {
                setChanged((all) => ({ ...all, [t.key]: next }));
                setDone(message);
              }}
            />
          );
        })}
      </div>
    </>
  );
}

function Page() {
  const [tab, setTab] = useState<"announcements" | "messages">("announcements");
  return (
    <>
      <div className="mb-5">
        <PageHeader title="Notifications" description="What the platform tells restaurants: your announcements, and the messages sent automatically." />
      </div>
      <div role="tablist" aria-label="Kind of notification" className="mb-5 flex gap-1 border-b border-line">
        {(
          [
            ["announcements", "Announcements"],
            ["messages", "Automatic messages"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cn("-mb-px h-10 border-b-2 px-4 text-sm font-medium transition-colors", tab === value ? "border-brand text-brand-strong" : "border-transparent text-muted hover:text-ink")}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "announcements" ? <AnnouncementList /> : <Templates />}
    </>
  );
}

export function AnnouncementsPage() {
  return (
    <NeedsPlatformPermission permission="announcements.manage">
      <Page />
    </NeedsPlatformPermission>
  );
}
