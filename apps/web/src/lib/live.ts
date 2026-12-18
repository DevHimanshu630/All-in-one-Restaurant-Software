"use client";

import { useEffect, useRef, useState } from "react";
import { API_PREFIX } from "./api-client";
import { env } from "./env";

/** Something that changed at the outlet. `hello` means the connection has (re)opened: load everything again. */
export interface LiveEvent {
  topic: string;
  action: string;
  [key: string]: unknown;
}

/** How long to wait before trying again when the connection was refused outright. */
const RETRY_MS = 5000;

interface Channel {
  source?: EventSource;
  timer?: ReturnType<typeof setTimeout>;
  connected: boolean;
  listeners: Set<(event: LiveEvent) => void>;
  status: Set<(connected: boolean) => void>;
}

/**
 * One connection per outlet for the whole page, however many parts of the
 * screen listen. A browser allows only a handful of connections to one
 * server, so each listener opening its own would starve ordinary requests.
 */
const channels = new Map<string, Channel>();

function connect(outletId: string, channel: Channel): void {
  const setConnected = (connected: boolean) => {
    channel.connected = connected;
    for (const tell of channel.status) tell(connected);
  };
  const source = new EventSource(`${env.NEXT_PUBLIC_API_URL}${API_PREFIX}/outlets/${outletId}/stream`, { withCredentials: true });
  channel.source = source;
  source.addEventListener("hello", () => {
    setConnected(true);
    for (const listener of channel.listeners) listener({ topic: "hello", action: "connected" });
  });
  source.addEventListener("change", (message) => {
    let event: LiveEvent;
    try {
      event = JSON.parse((message as MessageEvent<string>).data) as LiveEvent;
    } catch {
      // A message that cannot be read is skipped; the next one, or the fallback refresh, catches up.
      return;
    }
    for (const listener of channel.listeners) listener(event);
  });
  source.onerror = () => {
    setConnected(false);
    // The browser retries a dropped connection by itself. One that was refused stays closed, so try again later.
    if (source.readyState === EventSource.CLOSED && channels.get(outletId) === channel) {
      source.close();
      channel.timer = setTimeout(() => connect(outletId, channel), RETRY_MS);
    }
  };
}

// A page that is being left (or kept aside by the browser for the Back
// button) must give its connection up, or the few connections a browser
// allows to one server fill with streams nobody reads. It reconnects, and
// loads what it missed, if the person comes back to it.
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    for (const channel of channels.values()) {
      clearTimeout(channel.timer);
      channel.source?.close();
      channel.source = undefined;
      channel.connected = false;
    }
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    for (const [outletId, channel] of channels) if (!channel.source) connect(outletId, channel);
  });
}

/**
 * Listens to the live updates of an outlet. `onEvent` is called for every
 * change, and with `{ topic: "hello" }` each time the connection opens, so a
 * screen that was offline loads what it missed. Returns whether the
 * connection is up, for a "Live" or "Reconnecting" mark.
 */
export function useOutletEvents(outletId: string | undefined, onEvent: (event: LiveEvent) => void): boolean {
  const [connected, setConnected] = useState(false);
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  });

  useEffect(() => {
    if (!outletId || typeof EventSource === "undefined") return;
    let channel = channels.get(outletId);
    const fresh = !channel;
    if (!channel) {
      channel = { connected: false, listeners: new Set(), status: new Set() };
      channels.set(outletId, channel);
    }
    const joined = channel;
    const listener = (event: LiveEvent) => handler.current(event);
    joined.listeners.add(listener);
    joined.status.add(setConnected);
    let late: ReturnType<typeof setTimeout> | undefined;
    if (fresh) connect(outletId, joined);
    else if (joined.connected) {
      // The connection was already open: this listener still needs its first load.
      late = setTimeout(() => {
        setConnected(true);
        listener({ topic: "hello", action: "connected" });
      }, 0);
    }
    return () => {
      clearTimeout(late);
      joined.listeners.delete(listener);
      joined.status.delete(setConnected);
      setConnected(false);
      if (joined.listeners.size === 0) {
        clearTimeout(joined.timer);
        joined.source?.close();
        channels.delete(outletId);
      }
    };
  }, [outletId]);

  return connected;
}

/**
 * A short beep made in the browser, so no sound file is needed. `kind`
 * picks the tune: a new ticket, food that is ready, or a cancellation.
 * Browsers allow sound only after the person has tapped the page once.
 */
export function beep(kind: "new" | "ready" | "cancel" = "new"): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const context = new Ctx();
    const notes = kind === "ready" ? [660, 880, 1320] : kind === "cancel" ? [440, 330] : [880, 880];
    notes.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequency;
      oscillator.type = "sine";
      const start = context.currentTime + index * 0.18;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.3, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.17);
    });
    setTimeout(() => void context.close(), notes.length * 180 + 300);
  } catch {
    // No sound is not a reason to stop the screen.
  }
}

/** A yes/no choice this device remembers, such as "play a sound". */
export function readFlag(key: string, fallback: boolean): boolean {
  try {
    const stored = window.localStorage.getItem(key);
    return stored === null ? fallback : stored === "1";
  } catch {
    return fallback;
  }
}
export function writeFlag(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Private browsing: the choice lasts until the page is closed.
  }
}
