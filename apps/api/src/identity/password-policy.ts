import { BadRequestException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { password } from '../validation';
import { commonBases, commonPasswords } from './common-passwords';

/**
 * Rules for a password being set (sign-up, activation, recovery, change), on top of the length (SEC-22): customers
 * and Riders choose 8–128 characters (owner decision D10, 12 December 2026, and for Riders 15 December 2026); staff and
 * shops keep 15–128.
 * Signing in keeps checking only the length, so an existing password is never locked out.
 *
 * - No invisible or control characters (zero-width spaces, direction marks, BOM, no-break spaces), and no space at
 *   either end, which a pasted password often brings along: two passwords that look the same must be the same.
 * - At least 5 different characters: refuses "aaaaaaaaaaaaaaa" and "abababababababab".
 * - Not a straight run on the keyboard or the alphabet ("123456789012345", "qwertyuiopasdfgh"), forwards or backwards.
 * - Not one of the most common passwords (common-passwords.ts, several hundred), and not one of the most common words or
 *   names padded with digits or symbols ("mohamed2024", "zamalek1911!").
 * - Not built around the person's own phone number, in any form: +20…, 20…, the local 01…, the 10-digit national
 *   number or its last 9 digits. Every path that sets a password checks it: sign-up and recovery once the verified
 *   ticket names the phone, activation, and a change of password (the account's current phone).
 *
 * A full breached-password list (for example the k-anonymity Pwned Passwords API) is an owner decision: it sends a
 * hash prefix of every new password to an outside service.
 */
const invisible = /[\u0000-\u001f\u007f\u00a0\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;
const runs = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm', '1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p'];
const common = new Set(commonPasswords), bases = new Set(commonBases);
/** One word made only of letters, padded before or after with ASCII digits and symbols ("2024ahmed", "qwerty123!"). */
const padded = /^[\x21-\x40\x5b-\x60\x7b-\x7e]*([a-z]+)[\x21-\x40\x5b-\x60\x7b-\x7e]*$/;

function isRun(value: string): boolean {
  const lower = value.toLowerCase();
  for (const run of runs) {
    for (const seq of [run, [...run].reverse().join('')]) {
      // The password is made only of consecutive steps of this run (wrapping around), e.g. 123456789012345.
      let ok = lower.length > 0;
      for (let i = 1; i < lower.length && ok; i++) {
        const a = seq.indexOf(lower[i - 1]), b = seq.indexOf(lower[i]);
        ok = a !== -1 && b !== -1 && (a + 1) % seq.length === b;
      }
      if (ok) return true;
    }
  }
  return false;
}

/** The shortest password a role may choose (D10). Signing in only checks the overall 8–128 length. */
export const passwordMinimum = (role: UserRole | string): number => role === UserRole.CUSTOMER || role === UserRole.RIDER ? 8 : 15;

/** Refuses a new password shorter than the role allows; called once the account's role is known. */
export function longEnough(secret: string, role: UserRole | string): string {
  const min = passwordMinimum(role);
  if (secret.length < min) throw new BadRequestException(`Password must contain ${min}–128 characters`);
  return secret;
}

/** The forms of a phone number people type into a password: the full number, and for Egypt (+20) the local 0…, the
 *  national number without the 0 and its last 9 digits. Any other country: the full number and its last 9 digits. */
export function phoneForms(phone: string): string[] {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) return [];
  const forms = [digits, digits.slice(-9)];
  if (digits.startsWith('20')) { const national = digits.slice(2); forms.push(national, '0' + national); }
  return [...new Set(forms)];
}

/** Refuses a password that contains the phone number in any of its forms (also with spaces or dashes in between). */
export function notPhone(secret: string, phone: string): string {
  const typed = secret.replace(/\D/g, '');
  if (phoneForms(phone).some(form => typed.includes(form))) throw new BadRequestException('Password must not contain your phone number');
  return secret;
}

function isCommon(plain: string): boolean {
  if (common.has(plain)) return true;
  const word = padded.exec(plain)?.[1];
  return !!word && bases.has(word);
}

export function newPassword(value: unknown, phone?: string): string {
  const secret = password(value);
  if (invisible.test(secret)) throw new BadRequestException('Password must not contain invisible characters');
  if (secret !== secret.trim()) throw new BadRequestException('Password must not start or end with a space');
  if (new Set([...secret]).size < 5) throw new BadRequestException('Password is too easy to guess: use more different characters');
  const plain = secret.toLowerCase().replace(/[\s._-]/g, '');
  if (isRun(plain) || isCommon(plain)) throw new BadRequestException('Password is too easy to guess');
  if (phone) notPhone(secret, phone);
  return secret;
}
