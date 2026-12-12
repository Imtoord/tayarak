import type { Args, Translate } from './l10n.mjs';
export function fill(text: string, args?: Args): string;
export const arabic: Translate;
export function keepArabic<T extends string>(text: T): T;
export function msg<T extends string>(text: T): T;
