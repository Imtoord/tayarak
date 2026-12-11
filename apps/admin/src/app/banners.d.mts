export type Banner = { id: string; title: string; branchId: string | null; shopName: string | null; sortOrder: number; startsAt: string | null; endsAt: string | null; width: number; height: number; imageUrl: string; thumbUrl: string; live: boolean; createdAt: string };
export function parseBanners(rows: unknown): Banner[];
export function moment(value: unknown): string | undefined;
export function bannerQuery(values: { title?: unknown; branchId?: unknown; sortOrder?: unknown; startsAt?: unknown; endsAt?: unknown }): string;
