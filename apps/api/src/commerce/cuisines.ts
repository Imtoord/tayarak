import { BadRequestException } from '@nestjs/common';

/**
 * «أنواع الأكل» (owner, 19 December 2026): the kinds of food a shop can say it makes. The list is fixed here so the
 * customer app can draw each one with its own picture and Arabic name; a shop picks at most three.
 */
export const CUISINES = ['GRILL', 'KOSHARY', 'PIZZA', 'BURGER', 'CHICKEN', 'SHAWARMA', 'CREPE', 'SANDWICH', 'BREAKFAST', 'SEAFOOD', 'PASTA', 'ORIENTAL', 'SWEETS', 'DRINKS'] as const;
export type Cuisine = (typeof CUISINES)[number];
export const MAX_CUISINES = 3;

export const isCuisine = (value: unknown): value is Cuisine => typeof value === 'string' && (CUISINES as readonly string[]).includes(value);

/** A shop's list as sent by the portal: known names only, no repeats, at most three, in the order given. */
export function cuisineList(value: unknown): Cuisine[] {
  if (!Array.isArray(value)) throw new BadRequestException('cuisines must be a list');
  if (value.length > MAX_CUISINES) throw new BadRequestException(`At most ${MAX_CUISINES} cuisines`);
  const out: Cuisine[] = [];
  for (const item of value) {
    if (!isCuisine(item)) throw new BadRequestException('Unknown cuisine');
    if (out.includes(item)) throw new BadRequestException('Repeated cuisine');
    out.push(item);
  }
  return out;
}

/** The optional filter on the customer's shop list. */
export function cuisineFilter(value: unknown): Cuisine | undefined {
  if (value === undefined || value === '') return undefined;
  if (!isCuisine(value)) throw new BadRequestException('Unknown cuisine');
  return value;
}
