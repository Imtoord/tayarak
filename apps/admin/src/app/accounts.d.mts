import type { Tone } from './recovery.mjs';
export type Account = { id: string; phone: string; displayName: string; role: string; isActive: boolean; activated: boolean; mfaEnabled: boolean; mfaOffered?: boolean; canManage: boolean; canGetSetupCode?: boolean; email?: string | null; version: number; createdAt: string; riderStatus: string | null; regions: { id: string; name: string }[]; branches: { id: string; label: string; vendorName: string }[] };
export const roleLabels: Record<string, string>;
export function parseAccounts(page: unknown): { items: Account[]; creatableRoles: string[]; nextAfter: string | null };
export function accountState(row: Account): { label: string; tone: Tone };
export function grantsFor(role: string, regionId: string, branchIds: string[]): { regionIds: string[] } | { branchIds: string[] };
export function invitation(name: string, code: string, origin: string): string;
