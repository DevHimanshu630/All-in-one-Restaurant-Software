import { api } from "./api";

export interface DeviceSession {
  id: string;
  /** For example "Chrome on Windows". */
  device: string;
  ip: string | null;
  signedInAt: string;
  lastActiveAt: string;
  current: boolean;
}

export const listSessions = (signal?: AbortSignal) =>
  api<{ data: DeviceSession[] }>("/auth/sessions", { signal }).then((r) => r.data);

export const endSession = (id: string) =>
  api<void>(`/auth/sessions/${id}`, { method: "DELETE" });

export const endOtherSessions = () =>
  api<{ ended: number }>("/auth/sessions/end-others", { method: "POST" });

export function isPhone(device: string): boolean {
  return /iPhone|Android|iPad/.test(device);
}
