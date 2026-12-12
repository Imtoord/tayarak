import { BadRequestException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { password } from '../validation';

/**
 * Rules for a password being set (sign-up, activation, recovery, change), on top of the length (SEC-22): customers
 * choose 8–128 characters (owner decision D10, 12 December 2026); staff, shops and Riders keep 15–128.
 * Signing in keeps checking only the length, so an existing password is never locked out.
 *
 * - No invisible or control characters (zero-width spaces, direction marks, BOM): two passwords that look the same
 *   must be the same.
 * - At least 5 different characters: refuses "aaaaaaaaaaaaaaa" and "abababababababab".
 * - Not a straight run on the keyboard or the alphabet ("123456789012345", "qwertyuiopasdfgh"), forwards or backwards.
 * - Not one of the most common long passwords, and not built around the person's own phone number.
 *
 * A full breached-password list (for example the k-anonymity Pwned Passwords API) is an owner decision: it sends a
 * hash prefix of every new password to an outside service.
 */
const invisible = /[\u0000-\u001f\u007f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;
const runs = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm', '1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p'];
const common = new Set(['password', 'password1', 'password12', 'password123', 'iloveyou', 'iloveyou1', 'princess', 'sunshine', 'football', 'superman', 'trustno1', 'welcome1', 'tayarak1', 'tayarak12', 'tayarak123', 'egypt123', 'misr1234', 'masr1234', 'passwordpassword', 'password1234567', 'password12345678', 'iloveyouiloveyou', 'qwertyqwertyqwerty', 'welcomewelcome1', 'adminadminadmin', 'tayaraktayarak', 'tayarak123456789', 'letmeinletmein1']);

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
export const passwordMinimum = (role: UserRole | string): number => role === UserRole.CUSTOMER ? 8 : 15;

/** Refuses a new password shorter than the role allows; called once the account's role is known. */
export function longEnough(secret: string, role: UserRole | string): string {
  const min = passwordMinimum(role);
  if (secret.length < min) throw new BadRequestException(`Password must contain ${min}–128 characters`);
  return secret;
}

export function newPassword(value: unknown, phone?: string): string {
  const secret = password(value);
  if (invisible.test(secret)) throw new BadRequestException('Password must not contain invisible characters');
  if (new Set([...secret]).size < 5) throw new BadRequestException('Password is too easy to guess: use more different characters');
  const plain = secret.toLowerCase().replace(/[\s._-]/g, '');
  if (isRun(plain) || common.has(plain)) throw new BadRequestException('Password is too easy to guess');
  const digits = phone?.replace(/\D/g, '').slice(-9);
  if (digits && digits.length >= 8 && secret.replace(/\D/g, '').includes(digits)) throw new BadRequestException('Password must not contain your phone number');
  return secret;
}
