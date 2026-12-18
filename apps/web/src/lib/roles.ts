import { api } from "./api";
import type { Role } from "./auth";

export interface PermissionInfo {
  key: string;
  label: string;
  description: string;
  ownerOnly: boolean;
}
export interface RoleInfo {
  role: Role;
  editable: boolean;
  permissions: string[];
  defaults: string[];
  changed: boolean;
}
export interface RolePermissions {
  groups: { name: string; permissions: PermissionInfo[] }[];
  roles: RoleInfo[];
}

export const getRolePermissions = (signal?: AbortSignal) => api<RolePermissions>("/roles", { signal });
export const setRolePermissions = (role: Role, permissions: string[]) => api<RolePermissions>(`/roles/${role}/permissions`, { method: "PUT", body: { permissions } });
export const resetRolePermissions = (role: Role) => api<RolePermissions>(`/roles/${role}/permissions`, { method: "DELETE" });

/** What will change for a role when a draft is saved: the labels switched on and off. */
export function permissionChanges(saved: string[], draft: string[], labels: Record<string, string>): { added: string[]; removed: string[] } {
  return {
    added: draft.filter((key) => !saved.includes(key)).map((key) => labels[key] ?? key),
    removed: saved.filter((key) => !draft.includes(key)).map((key) => labels[key] ?? key),
  };
}

/** True when two permission lists hold the same permissions, in any order. */
export const samePermissions = (a: string[], b: string[]) => a.length === b.length && a.every((key) => b.includes(key));
