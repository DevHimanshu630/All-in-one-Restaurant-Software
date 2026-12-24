"use client";

import { ArrowDownLeft, ArrowUpRight, Inbox, Link2, Lock, RefreshCw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { control, Done, Empty, Failed, LoadingRows, messageOf, Pager, Panel, useLoad } from "@/components/platform/shared";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { PasswordField, TextField } from "@/components/ui/text-field";
import { can, readFormError } from "@/lib/auth";
import {
  type Connection,
  connectionProblems,
  connectionValues,
  DEMO_DELIVERY,
  demoOrderResult,
  formatDateTime,
  type ItemLink,
  listAlerts,
  listItemLinks,
  listMessages,
  listProviders,
  MESSAGE_STATUS_WORDS,
  type MessageStatus,
  messageTitle,
  type Provider,
  providerState,
  removeConnection,
  retryMessage,
  saveConnection,
  sendDemoOrder,
  SERVICE_NAMES,
  setItemLink,
  switchConnection,
} from "@/lib/integrations";
import { listItems } from "@/lib/menu";
import { listOutlets } from "@/lib/outlets";
import { formatDate } from "@/lib/subscription";

interface OutletOption {
  id: string;
  name: string;
}

type Notice = { ok: boolean; message: string };

/** Add keys for a service, or replace the ones it has. A secret is never shown again once saved. */
function KeysDialog({
  provider,
  connection,
  outlets,
  onClose,
  onSaved,
}: {
  provider: Provider;
  connection?: Connection;
  /** The outlets that can still be connected; only asked for services that are set up per outlet. */
  outlets: OutletOption[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(provider.fields.map((f) => [f.key, f.secret ? "" : (connection?.settings[f.key] ?? "")])));
  const [outletId, setOutletId] = useState(connection?.outletId ?? (outlets.length === 1 ? outlets[0].id : ""));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);
  const askOutlet = provider.perOutlet && !connection;
  const formId = `keys-${provider.key}`;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems = connectionProblems(provider.fields, values, connection);
    if (askOutlet && !outletId) problems.outletId = "Choose the outlet.";
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      await saveConnection({ provider: provider.key, outletId: provider.perOutlet ? outletId || null : null, values: connectionValues(provider.fields, values) });
      onSaved(connection ? `The keys of ${provider.name} were replaced. They are used from the next message on.` : `${provider.name} is connected.`);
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
      title={connection ? `Replace the keys of ${provider.name}` : `Connect ${provider.name}`}
      description={connection ? "Fill in only the secret keys you want to change. The ones you leave empty stay as they are." : provider.about}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            {connection ? "Save keys" : "Connect"}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate autoComplete="off" className="space-y-4">
        {alert && <FormAlert {...alert} />}
        {askOutlet && (
          <SelectField label="Outlet" value={outletId} onChange={(e) => setOutletId(e.target.value)} error={errors.outletId} hint="Each outlet is connected on its own.">
            <option value="">Choose an outlet</option>
            {outlets.map((outlet) => (
              <option key={outlet.id} value={outlet.id}>
                {outlet.name}
              </option>
            ))}
          </SelectField>
        )}
        {provider.fields.map((field) => {
          const kept = connection?.hints[field.key];
          const set = (value: string) => setValues((current) => ({ ...current, [field.key]: value }));
          return field.secret ? (
            <PasswordField
              key={field.key}
              label={field.label}
              name={`${provider.key}-${field.key}`}
              autoComplete="new-password"
              optional={field.optional}
              value={values[field.key] ?? ""}
              onChange={(e) => set(e.target.value)}
              error={errors[field.key]}
              placeholder={kept ? `Now ending in ${kept.replace(/^•+/, "") || "…"}` : undefined}
              hint={[field.hint, kept ? "Leave empty to keep the current one." : "Stored safely. After saving, only its last 4 characters are shown."].filter(Boolean).join(" ")}
            />
          ) : (
            <TextField
              key={field.key}
              label={field.label}
              name={`${provider.key}-${field.key}`}
              autoComplete="off"
              optional={field.optional}
              value={values[field.key] ?? ""}
              onChange={(e) => set(e.target.value)}
              error={errors[field.key]}
              hint={field.hint}
            />
          );
        })}
      </form>
    </Dialog>
  );
}

function RemoveDialog({ provider, where, connection, onClose, onRemoved }: { provider: Provider; where?: string; connection: Connection; onClose: () => void; onRemoved: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  async function remove() {
    setBusy(true);
    setProblem(undefined);
    try {
      await removeConnection(connection.id);
      onRemoved(`${provider.name}${where ? ` at ${where}` : ""} was removed.`);
    } catch (error) {
      setProblem(messageOf(error));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Remove ${provider.name}${where ? ` at ${where}` : ""}?`}
      description="Its keys are deleted and RMS stops using this service. To use it again you will have to enter the keys again. To pause it instead, switch it off."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Keep it
          </Button>
          <Button onClick={() => void remove()} loading={busy} className="bg-danger hover:bg-danger/90">
            Remove
          </Button>
        </>
      }
    >
      {problem && <FormAlert message={problem} />}
    </Dialog>
  );
}

function ProviderCard({
  provider,
  outlets,
  canChange,
  busy,
  onConnect,
  onReplace,
  onSwitch,
  onRemove,
  onTestOrder,
}: {
  provider: Provider;
  outlets: OutletOption[];
  canChange: boolean;
  busy?: string;
  onConnect: () => void;
  onReplace: (connection: Connection) => void;
  onSwitch: (connection: Connection) => void;
  onRemove: (connection: Connection) => void;
  onTestOrder: (connection: Connection) => void;
}) {
  const state = providerState(provider);
  const outletName = (id: string | null) => (id ? (outlets.find((o) => o.id === id)?.name ?? "An outlet that is no longer active") : "All outlets");
  const free = provider.perOutlet ? outlets.filter((o) => !provider.connections.some((c) => c.outletId === o.id)) : [];
  const canConnect = provider.available && canChange && (provider.perOutlet ? free.length > 0 : provider.connections.length === 0);

  return (
    <section aria-label={provider.name} className="flex min-w-0 flex-col rounded-card border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <h3 className="text-base font-semibold text-ink">{provider.name}</h3>
        <Badge tone={state.tone}>{state.label}</Badge>
      </div>
      <p className="mt-1 text-sm text-muted">{provider.about}</p>

      {provider.connections.length > 0 && (
        <ul className="mt-4 space-y-3">
          {provider.connections.map((connection) => {
            const on = connection.status === "active";
            return (
              <li key={connection.id} className="min-w-0 rounded-control border border-line p-3.5">
                {provider.perOutlet && (
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words text-sm font-medium text-ink">{outletName(connection.outletId)}</span>
                    <Badge tone={on ? "success" : "warning"}>{on ? "Connected" : "Switched off"}</Badge>
                  </div>
                )}
                <dl className="grid gap-x-4 gap-y-2.5 sm:grid-cols-2">
                  {provider.fields.map((field) => {
                    const value = field.secret ? connection.hints[field.key] : connection.settings[field.key];
                    return (
                      <div key={field.key} className="min-w-0">
                        <dt className="text-xs font-medium uppercase tracking-wide text-muted">{field.label}</dt>
                        <dd className={`mt-0.5 break-all text-sm text-ink ${field.secret ? "font-mono" : ""}`}>
                          {value ? (
                            <>
                              {value}
                              {field.secret && <span className="sr-only"> (hidden; only the end is shown)</span>}
                            </>
                          ) : (
                            <span className="font-sans text-muted">Not set</span>
                          )}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
                <p className="mt-2.5 text-xs text-muted">Last changed {formatDate(connection.updatedAt)}</p>
                {provider.key === DEMO_DELIVERY && on && connection.outletId && (
                  <div className="mt-3 rounded-control bg-canvas p-3">
                    <p className="text-sm text-muted">Try the flow: a made-up order arrives as if from a delivery app and goes to the kitchen. This is a stand-in, not a real delivery service.</p>
                    <Button variant="secondary" size="sm" className="mt-2.5" loading={busy === `test:${connection.id}`} onClick={() => onTestOrder(connection)}>
                      Send a test order
                    </Button>
                  </div>
                )}
                {canChange && (
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
                    <Button variant="secondary" size="sm" onClick={() => onReplace(connection)}>
                      Replace keys
                    </Button>
                    <Button variant="secondary" size="sm" loading={busy === `switch:${connection.id}`} onClick={() => onSwitch(connection)}>
                      {on ? "Switch off" : "Switch on"}
                    </Button>
                    <Button variant="ghost" size="sm" className="text-danger hover:bg-danger-soft hover:text-danger" onClick={() => onRemove(connection)}>
                      Remove
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canConnect && (
        <div className="mt-4 flex flex-1 items-end">
          <Button variant={provider.connections.length === 0 ? "primary" : "secondary"} onClick={onConnect} aria-label={`Connect ${provider.name}${provider.connections.length > 0 ? " to another outlet" : ""}`}>
            {provider.connections.length === 0 ? "Connect" : "Connect another outlet"}
          </Button>
        </div>
      )}
    </section>
  );
}

/** Every item on the menu, for matching. A menu is at most a few hundred items. */
async function allMenuItems(signal: AbortSignal): Promise<{ id: string; name: string }[]> {
  const items: { id: string; name: string }[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const result = await listItems({ page, pageSize: 100, sort: "name:asc" }, signal);
    items.push(...result.data.map((item) => ({ id: item.id, name: item.name })));
    if (page >= result.meta.totalPages) break;
  }
  return items;
}

function ItemMatching({ turn }: { turn: number }) {
  const links = useLoad((signal) => listItemLinks(signal), [turn]);
  const count = links.latest?.length ?? 0;
  const menu = useLoad((signal) => (count > 0 ? allMenuItems(signal) : Promise.resolve([])), [count > 0]);
  const [changed, setChanged] = useState<Record<string, ItemLink>>({});
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<{ id: string; message: string }>();
  const rows = (links.latest ?? []).map((link) => changed[link.id] ?? link);
  const unmatched = rows.filter((row) => !row.itemId).length;

  async function match(link: ItemLink, itemId: string) {
    setBusy(link.id);
    setProblem(undefined);
    try {
      const saved = await setItemLink(link.id, itemId || null);
      setChanged((current) => ({ ...current, [link.id]: saved }));
    } catch (error) {
      setProblem({ id: link.id, message: messageOf(error) });
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section aria-labelledby="match-items" className="mt-8">
      <div className="mb-3">
        <h2 id="match-items" className="text-base font-semibold text-ink">
          Match items
        </h2>
        <p className="mt-1 text-sm text-muted">
          A delivery app has its own list of items. Tell RMS which item on your menu each one is, and from the next order on it reaches the kitchen and your stock by itself.
        </p>
      </div>
      <Panel>
        {!links.latest && links.load.phase === "loading" && <LoadingRows rows={3} />}
        {!links.latest && links.load.phase === "failed" && <Failed what="The items" message={links.load.message} onRetry={links.reload} />}
        {links.latest && rows.length === 0 && <Empty icon={Link2} title="Nothing to match yet" text="Items show up here when the first order from a delivery app comes in." />}
        {rows.length > 0 && (
          <>
            <p className="border-b border-line px-4 py-3 text-sm text-ink">
              {unmatched === 0 ? "Every item is matched." : unmatched === 1 ? "1 item is waiting to be matched." : `${unmatched} items are waiting to be matched.`}
            </p>
            {menu.load.phase === "failed" && (
              <p role="alert" className="border-b border-line px-4 py-3 text-sm text-danger">
                Your menu could not be loaded, so items cannot be matched right now. {menu.load.message}{" "}
                <button type="button" onClick={menu.reload} className="font-medium underline">
                  Try again
                </button>
              </p>
            )}
            <ul className="divide-y divide-line">
              {rows.map((link) => {
                const options = menu.latest ?? [];
                const known = !link.itemId || options.some((o) => o.id === link.itemId);
                return (
                  <li key={link.id} className="grid gap-2.5 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,18rem)] sm:items-center sm:gap-4">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-ink">{link.name}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-muted">
                        {link.platformName}
                        {!link.itemId && <Badge tone="warning">Not matched</Badge>}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <select
                        aria-label={`Menu item for ${link.name}`}
                        value={link.itemId ?? ""}
                        disabled={busy === link.id || !menu.latest}
                        onChange={(e) => void match(link, e.target.value)}
                        className={`${control} w-full min-w-0 disabled:opacity-60`}
                      >
                        <option value="">Not on my menu</option>
                        {!known && <option value={link.itemId!}>{link.itemName ?? "An item no longer on the menu"}</option>}
                        {options.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                      {problem?.id === link.id && (
                        <p role="alert" className="mt-1.5 text-sm text-danger">
                          {problem.message}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Panel>
    </section>
  );
}

function Activity({ services, turn, onChanged }: { services: { key: string; name: string }[]; turn: number; onChanged: () => void }) {
  const [provider, setProvider] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string>();
  const [notice, setNotice] = useState<Notice>();
  const rangeProblem = from && to && from > to ? "The start date is after the end date." : undefined;
  const { load, reload, latest } = useLoad(
    (signal) => (rangeProblem ? new Promise<never>(() => undefined) : listMessages({ page, provider, status, from, to }, signal)),
    [page, provider, status, from, to, rangeProblem, turn],
  );
  const filtered = provider !== "" || status !== "" || from !== "" || to !== "";
  const change = (apply: () => void) => {
    apply();
    setPage(1);
  };

  async function sendAgain(id: string) {
    setBusy(id);
    setNotice(undefined);
    try {
      await retryMessage(id);
      setNotice({ ok: true, message: "It is being sent again. Refresh in a moment to see how it went." });
      onChanged();
    } catch (error) {
      setNotice({ ok: false, message: messageOf(error) });
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section aria-labelledby="recent-activity" className="mt-8">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="recent-activity" className="text-base font-semibold text-ink">
            Recent activity
          </h2>
          <p className="mt-1 text-sm text-muted">Everything RMS sent to these services and received from them in the last 30 days.</p>
        </div>
        <Button variant="secondary" size="sm" onClick={reload}>
          <RefreshCw aria-hidden className="size-4" />
          Refresh
        </Button>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end">
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink sm:w-48">
          Service
          <select value={provider} onChange={(e) => change(() => setProvider(e.target.value))} className={`${control} w-full min-w-0`}>
            <option value="">All</option>
            {services.map((service) => (
              <option key={service.key} value={service.key}>
                {service.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink sm:w-48">
          Status
          <select value={status} onChange={(e) => change(() => setStatus(e.target.value))} className={`${control} w-full min-w-0`}>
            <option value="">All</option>
            {(Object.keys(MESSAGE_STATUS_WORDS) as MessageStatus[]).map((key) => (
              <option key={key} value={key}>
                {MESSAGE_STATUS_WORDS[key].label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink">
          From
          <input type="date" value={from} max={to || undefined} onChange={(e) => change(() => setFrom(e.target.value))} className={`${control} w-full min-w-0`} />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink">
          To
          <input type="date" value={to} min={from || undefined} onChange={(e) => change(() => setTo(e.target.value))} className={`${control} w-full min-w-0`} />
        </label>
        {filtered && (
          <Button
            variant="ghost"
            className="col-span-2"
            onClick={() =>
              change(() => {
                setProvider("");
                setStatus("");
                setFrom("");
                setTo("");
              })
            }
          >
            Clear filters
          </Button>
        )}
      </div>
      {rangeProblem && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {rangeProblem}
        </p>
      )}
      {notice && (notice.ok ? <Done>{notice.message}</Done> : <div className="mb-4"><FormAlert message={notice.message} /></div>)}

      <Panel>
        {!latest && load.phase === "loading" && <LoadingRows />}
        {load.phase === "failed" && <Failed what="The activity" message={load.message} onRetry={reload} />}
        {load.phase !== "failed" && latest && latest.data.length === 0 && (
          <Empty icon={Inbox} title={filtered ? "Nothing matches" : "No activity yet"} text={filtered ? "Try a different service, status or dates." : "Messages to customers, payments and delivery-app orders show up here as they happen."} />
        )}
        {load.phase !== "failed" && latest && latest.data.length > 0 && (
          <>
            <ul className="divide-y divide-line" aria-busy={load.phase === "loading" || undefined}>
              {latest.data.map((message) => {
                const words = MESSAGE_STATUS_WORDS[message.status] ?? { label: message.status, tone: "neutral" as const };
                const sent = message.direction === "out";
                const Arrow = sent ? ArrowUpRight : ArrowDownLeft;
                return (
                  <li key={message.id} className="flex flex-col gap-2.5 p-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <div className="flex min-w-0 gap-3">
                      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-canvas text-muted">
                        <Arrow aria-hidden className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="break-words text-sm font-medium text-ink">{messageTitle(message)}</p>
                        <p className="mt-0.5 text-sm text-muted">
                          {sent ? "Sent to" : "Received from"} {message.providerName} · {formatDateTime(message.createdAt)}
                          {message.attempts > 1 ? ` · tried ${message.attempts} times` : ""}
                        </p>
                        {message.error && message.status !== "succeeded" && <p className={`mt-1 break-words text-sm ${message.status === "blocked" || message.status === "ignored" ? "text-muted" : "text-danger"}`}>{message.error}</p>}
                        {message.status === "failed" && message.nextAttemptAt && <p className="mt-1 text-sm text-muted">Next try at {formatDateTime(message.nextAttemptAt)}.</p>}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 pl-11 sm:pl-0">
                      <Badge tone={words.tone}>{words.label}</Badge>
                      {message.canRetry && (
                        <Button variant="secondary" size="sm" loading={busy === message.id} onClick={() => void sendAgain(message.id)} aria-label={`Send again: ${messageTitle(message)}`}>
                          Send again
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <Pager meta={latest.meta} onPage={setPage} noun="messages" />
          </>
        )}
      </Panel>
    </section>
  );
}

function Connections() {
  const { session } = useSession();
  const canChange = can(session, "integrations.credentials");
  const [turn, setTurn] = useState(0);
  const [activityTurn, setActivityTurn] = useState(0);
  // The list of services, with the ends of their keys, is for the owner alone.
  const providers = useLoad((signal) => (canChange ? listProviders(signal) : Promise.resolve<Provider[]>([])), [turn, canChange]);
  const alerts = useLoad((signal) => listAlerts(signal), [turn, activityTurn]);
  const outlets = useLoad<OutletOption[]>(
    (signal) =>
      canChange
        ? listOutlets({ page: 1, pageSize: 100, status: "active" }, signal)
            .then((page) => page.data.map((o) => ({ id: o.id, name: o.name })))
            .catch((error: unknown) => {
              if (signal.aborted) throw error;
              return session.outlets;
            })
        : Promise.resolve(session.outlets),
    [canChange],
  );
  const [keys, setKeys] = useState<{ provider: Provider; connection?: Connection }>();
  const [removing, setRemoving] = useState<{ provider: Provider; connection: Connection }>();
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState<string>();
  const outletList = outlets.latest ?? session.outlets;
  const outletName = (id: string | null) => (id ? outletList.find((o) => o.id === id)?.name : undefined);

  const act = async (key: string, work: () => Promise<Notice>) => {
    setBusy(key);
    setNotice(undefined);
    try {
      setNotice(await work());
      setTurn((n) => n + 1);
    } catch (error) {
      setNotice({ ok: false, message: messageOf(error) });
    } finally {
      setBusy(undefined);
    }
  };
  const done = (message: string) => {
    setKeys(undefined);
    setRemoving(undefined);
    setNotice({ ok: true, message });
    setTurn((n) => n + 1);
  };

  const list = providers.latest;
  const services = list && list.length > 0 ? [{ key: "email", name: "Email" }, ...list.filter((p) => p.available).map((p) => ({ key: p.key, name: p.name }))] : SERVICE_NAMES;

  return (
    <>
      <div className="mb-6">
        <PageHeader title="Connections" description="The outside services RMS works with for you: online payments, messages to customers and delivery apps." />
      </div>

      {(alerts.latest ?? []).map((alert) => (
        <div key={alert.id} role="alert" className="mb-4 flex gap-2.5 rounded-control border border-warning/30 bg-warning-soft p-3 text-sm text-ink">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="min-w-0">
            <p className="font-medium">
              {alert.providerName} keeps failing: {alert.failures} failed tries since {formatDateTime(alert.openedAt)}.
            </p>
            {alert.lastError && <p className="mt-0.5 break-words">Last problem: {alert.lastError}</p>}
            <p className="mt-0.5 text-muted">Check its keys below. This warning goes away by itself when the service works again.</p>
          </div>
        </div>
      ))}

      {notice && (notice.ok ? <Done>{notice.message}</Done> : <div className="mb-4"><FormAlert message={notice.message} /></div>)}

      <section aria-labelledby="services">
        <h2 id="services" className="sr-only">
          Services
        </h2>
        {!canChange ? (
          <Panel className="flex items-start gap-3 p-5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-canvas text-muted">
              <Lock aria-hidden className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="font-medium text-ink">Only the owner can connect services and change their keys</p>
              <p className="mt-1 text-sm text-muted">You can see what was sent and received below, send a failed message again and match delivery-app items to the menu.</p>
            </div>
          </Panel>
        ) : !list ? (
          providers.load.phase === "failed" ? (
            <Panel>
              <Failed what="Your connections" message={providers.load.message} onRetry={providers.reload} />
            </Panel>
          ) : (
            <div aria-busy aria-label="Loading" className="grid gap-4 lg:grid-cols-2">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-40 animate-pulse rounded-card border border-line bg-surface" />
              ))}
            </div>
          )
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {list.map((provider) => (
              <ProviderCard
                key={provider.key}
                provider={provider}
                outlets={outletList}
                canChange={canChange}
                busy={busy}
                onConnect={() => setKeys({ provider })}
                onReplace={(connection) => setKeys({ provider, connection })}
                onRemove={(connection) => setRemoving({ provider, connection })}
                onSwitch={(connection) =>
                  void act(`switch:${connection.id}`, async () => {
                    const on = connection.status !== "active";
                    await switchConnection(connection.id, on);
                    return { ok: true, message: on ? `${provider.name} is switched on again.` : `${provider.name} is switched off. Its keys are kept; switch it on again whenever you like.` };
                  })
                }
                onTestOrder={(connection) =>
                  void act(`test:${connection.id}`, async () => {
                    const sent = await sendDemoOrder(connection.outletId!);
                    setActivityTurn((n) => n + 1);
                    return demoOrderResult(sent.result, sent.platformOrderId);
                  })
                }
              />
            ))}
          </div>
        )}
      </section>

      <p className="mt-4 text-sm text-muted">
        Which messages your customers get is chosen under{" "}
        <Link href="/settings/customer-messages" className="font-medium text-brand hover:underline">
          Customer messages
        </Link>
        .
      </p>

      <ItemMatching turn={activityTurn} />
      <Activity services={services} turn={activityTurn} onChanged={() => setActivityTurn((n) => n + 1)} />

      {keys && (
        <KeysDialog
          provider={keys.provider}
          connection={keys.connection}
          outlets={outletList.filter((o) => !keys.provider.connections.some((c) => c.outletId === o.id))}
          onClose={() => setKeys(undefined)}
          onSaved={done}
        />
      )}
      {removing && (
        <RemoveDialog
          provider={removing.provider}
          connection={removing.connection}
          where={removing.provider.perOutlet ? outletName(removing.connection.outletId) : undefined}
          onClose={() => setRemoving(undefined)}
          onRemoved={done}
        />
      )}
    </>
  );
}

export function ConnectionsPage() {
  return (
    <RequirePermission permission="integrations.view">
      <Connections />
    </RequirePermission>
  );
}
