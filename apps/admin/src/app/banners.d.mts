export type Banner = { id: string; title: string; caption: string | null; badge: string | null; branchId: string | null; shopName: string | null; sortOrder: number; startsAt: string | null; endsAt: string | null; width: number; height: number; imageUrl: string; thumbUrl: string; live: boolean; shopClosed?: boolean; createdAt: string };
type Values = { title?: unknown; caption?: unknown; badge?: unknown; branchId?: unknown; sortOrder?: unknown; startsAt?: unknown; endsAt?: unknown };
export function parseBanners(rows: unknown): Banner[];
export function moment(value: unknown): string | undefined;
export function bannerQuery(values: Values): string;
export function bannerEdit(values: Values): { title: string; caption: string | null; badge: string | null; branchId: string | null; sortOrder: number; startsAt: string | null; endsAt: string | null };
export function localValue(iso: string | null): string;
