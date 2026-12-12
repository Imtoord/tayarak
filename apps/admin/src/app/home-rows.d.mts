export type HomeCategory = { id: string; nameAr: string; nameEn: string; sections: string[]; sortOrder: number; version: number; products: number; createdAt: string };
export type ShopSection = { form: string; example: string; products: number; categoryId: string | null };
export type FeaturedShop = { id: string; branchId: string; shopName: string; sortOrder: number; endsAt: string | null; createdAt: string; ended: boolean; shown: boolean };
export function parseCategories(value: unknown): { categories: HomeCategory[]; sections: ShopSection[] };
export function parseFeatured(rows: unknown): FeaturedShop[];
export function sectionList(value: unknown): string[];
export function categoryBody(values: { nameAr?: unknown; nameEn?: unknown; sections?: unknown; sortOrder?: unknown }): { nameAr: string; nameEn: string; sections: string[]; sortOrder: number };
export function featureBody(values: { branchId?: unknown; sortOrder?: unknown; endsAt?: unknown }, now?: Date): { branchId: string; sortOrder: number; endsAt?: string };
