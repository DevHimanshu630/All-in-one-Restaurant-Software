import { api } from "./api";
import type { Role, Session } from "./auth";

export interface Staff {
  id: string;
  name: string;
  email: string | null;
  mobile: string | null;
  role: Role;
  status: "active" | "deactivated";
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  deactivatedAt: string | null;
  deactivationReason: string | null;
  /** The outlets the person is assigned to. Empty for an owner, who has all. */
  outletIds: string[];
}

export interface Page<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface StaffWithPassword {
  staff: Staff;
  temporaryPassword: string;
}

export const ROLES: { value: Role; label: string; description: string }[] = [
  { value: "owner", label: "Owner", description: "Everything, including the subscription and other owners." },
  { value: "manager", label: "Manager", description: "Runs the restaurant: staff, menu, billing and reports." },
  { value: "cashier", label: "Cashier", description: "Billing and orders at the counter." },
  { value: "waiter", label: "Waiter", description: "Takes and updates orders." },
  { value: "kitchen", label: "Kitchen", description: "The kitchen screen only." },
  { value: "storekeeper", label: "Storekeeper", description: "Stock only: purchases, counts, wastage and transfers." },
];

export const listStaff = (
  query: { page: number; pageSize?: number; q?: string; status?: "active" | "deactivated" },
  signal?: AbortSignal,
) =>
  api<Page<Staff>>("/staff", {
    signal,
    query: { page: query.page, pageSize: query.pageSize ?? 20, sort: "name:asc", q: query.q || undefined, status: query.status },
  });

export const createStaff = (input: { name: string; role: Role; mobile?: string; email?: string; outletIds?: string[] }) =>
  api<StaffWithPassword>("/staff", { method: "POST", body: input });

export const setStaffOutlets = (id: string, outletIds: string[]) =>
  api<Staff>(`/staff/${id}/outlets`, { method: "PUT", body: { outletIds } });

/** "Bandra, Andheri" for the outlets a person works at, or why there is no list. */
export function staffOutletsText(staff: Pick<Staff, "role" | "outletIds">, outlets: { id: string; name: string }[]): string {
  if (staff.role === "owner") return "All outlets";
  if (staff.outletIds.length === 0) return "No outlet";
  const names = staff.outletIds.map((id) => outlets.find((o) => o.id === id)?.name).filter((name): name is string => Boolean(name));
  const hidden = staff.outletIds.length - names.length;
  // Outlets the viewer cannot see themselves are counted, not named.
  if (names.length === 0) return hidden === 1 ? "1 other outlet" : `${hidden} other outlets`;
  return hidden > 0 ? `${names.join(", ")} + ${hidden} more` : names.join(", ");
}

export const changeStaffRole = (id: string, role: Role) =>
  api<Staff>(`/staff/${id}/role`, { method: "PATCH", body: { role } });

export const deactivateStaff = (id: string, reason: string) =>
  api<Staff>(`/staff/${id}/deactivate`, { method: "POST", body: { reason } });

export const reactivateStaff = (id: string) =>
  api<Staff>(`/staff/${id}/reactivate`, { method: "POST" });

export const signOutStaff = (id: string) =>
  api<{ ended: number }>(`/staff/${id}/sign-out`, { method: "POST" });

export const resetStaffPassword = (id: string) =>
  api<StaffWithPassword>(`/staff/${id}/reset-password`, { method: "POST" });

/** What the signed-in user may do to this person. Mirrors the API's rules. */
export function staffActions(session: Session, staff: Staff) {
  const isSelf = staff.id === session.user.id;
  const blockedOwner = staff.role === "owner" && session.user.role !== "owner";
  const canManage = !isSelf && !blockedOwner;
  return {
    canManage,
    reason: isSelf
      ? "This is you. Use your own menu at the top right."
      : blockedOwner
        ? "Only an owner can change an owner's account."
        : undefined,
    /** Roles this user may give out. */
    assignableRoles: ROLES.filter((r) => r.value !== "owner" || session.user.role === "owner"),
  };
}

// Times are shown in India time whatever the device is set to, so a record
// reads the same for everyone. Outlet-level timezones come with RMS-349.
const DATE = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

export function formatDateTime(iso: string | null): string {
  return iso ? DATE.format(new Date(iso)) : "Never";
}

/** "+919876543210" → "+91 98765 43210", which is easier to read out. */
export function formatMobile(mobile: string): string {
  const match = /^\+91(\d{5})(\d{5})$/.exec(mobile);
  return match ? `+91 ${match[1]} ${match[2]}` : mobile;
}
