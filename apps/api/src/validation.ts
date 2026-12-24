import { BadRequestException } from '@nestjs/common';

export function object(value: unknown, allowed: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('Expected an object');
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some(key => !allowed.includes(key))) throw new BadRequestException('Unknown field');
  return result;
}
export function text(value: unknown, name: string, max = 200): string {
  // PostgreSQL text cannot hold a NUL character.
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) throw new BadRequestException(`Invalid ${name}`);
  return value.trim();
}
export function phone(value: unknown): string {
  const result = text(value, 'phone', 16);
  if (!/^\+[1-9]\d{7,14}$/.test(result)) throw new BadRequestException('Use E.164 phone format');
  // Typed as +20 010…: the apps before 23 December 2026 send the extra 0 along. Dropped wherever a phone is read, so
  // that signing up, signing in and changing the number all mean the same phone.
  return result.replace(/^\+200(1[0125]\d{8})$/, '+20$1');
}
/** Arabic (٠١٢) and Persian (۰۱۲) digits as the 0-9 that phones, codes and order numbers are stored in. */
export const latinDigits = (value: string): string => value.replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 0xf));
/** A phone as people type or paste it: Arabic digits, spaces, dashes, brackets and invisible direction marks. */
export const plainPhone = (value: string): string => latinDigits(value).replace(/[\s().\-\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');
/** 010…, 2010…, +20 10… and +20 010… in the form phones are stored in; null for anything that is not an Egyptian mobile. */
export function egyptianMobile(plain: string): string | null {
  const found = /^(?:(?:\+|00)?20)?0?(1[0125]\d{8})$/.exec(plain);
  return found && plain !== found[1] ? `+20${found[1]}` : null;
}
/** What staff type into a search, in the form phones are stored in; null when it is not a phone of `digits` or more. */
export function searchedPhone(typed: string, digits: number): string | null {
  const plain = plainPhone(typed), mobile = egyptianMobile(plain);
  if (mobile) return mobile;
  if (!/^\+?\d{1,15}$/.test(plain) || plain.replace('+', '').length < digits) return null;
  return plain.startsWith('+') ? plain : plain.startsWith('00') ? `+${plain.slice(2)}` : plain.startsWith('0') ? `+2${plain}` : `+${plain}`;
}
/** A password typed to sign in or to prove ownership: 8–128 characters (the shortest a customer may choose, D10). */
export function password(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) throw new BadRequestException('Password must contain 8–128 characters');
  return value;
}
export function coordinate(value: unknown, name: string, limit: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limit) throw new BadRequestException(`Invalid ${name}`);
  return value;
}

export function integer(value: unknown, name: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > 2147483647) throw new BadRequestException(`Invalid ${name}`);
  return value;
}

export function boolean(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new BadRequestException(`Invalid ${name}`);
  return value;
}

/** A day that exists on the calendar, YYYY-MM-DD, from 2000 on. JavaScript reads 2026-02-30 as 2 March, but PostgreSQL refuses it. */
export function calendarDay(value: unknown, name: string): string {
  const day = text(value, name, 10);
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) throw new BadRequestException(`${name} must be a real day, YYYY-MM-DD`);
  return day;
}
