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
    let source: EventSource | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const open = () => {
      source = new EventSource(`${env.NEXT_PUBLIC_API_URL}${API_PREFIX}/outlets/${outletId}/stream`, { withCredentials: true });
      source.addEventListener("hello", () => {
        setConnected(true);
        handler.current({ topic: "hello", action: "connected" });
      });
      source.addEventListener("change", (message) => {
        try {
          handler.current(JSON.parse((message as MessageEvent<string>).data) as LiveEvent);
        } catch {
          // A message that cannot be read is skipped; the next one, or the fallback refresh, catches up.
        }
      });
      source.onerror = () => {
        setConnected(false);
        // The browser retries a dropped connection by itself. One that was refused stays closed, so try again later.
        if (source?.readyState === EventSource.CLOSED && !closed) {
          source.close();
          timer = setTimeout(open, RETRY_MS);
        }
      };
    };
    open();
    return () => {
      closed = true;
      clearTimeout(timer);
      source?.close();
      setConnected(false);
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
