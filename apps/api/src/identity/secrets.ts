import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { hashToken } from './password';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const ticket = (): string => randomBytes(32).toString('base64url');
export const numberCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');
/** 50 random bits without look-alike characters, so it can be read out over the phone. */
export const spokenCode = (): string => Array.from({ length: 10 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(0, 32)]).join('').replace(/(.{5})/, '$1-');
/** The code as it was made, however it was typed: small letters, dashes, spaces, or an Arabic or Persian keyboard's digits. */
export const normalCode = (value: string): string => value.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, digit => String(digit.charCodeAt(0) & 15)).toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The owning record is part of the hash, so a stored hash is useless for any other record. */
export const codeHash = (owner: string, code: string): string => hashToken(`${owner}:${normalCode(code)}`);
export const sameHash = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function base32(bytes: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) { value = value << 8 | byte; bits += 8; while (bits >= 5) { out += alphabet[value >>> (bits -= 5) & 31]; value &= (1 << bits) - 1; } }
  return bits ? out + alphabet[value << (5 - bits) & 31] : out;
}
/** RFC 6238: SHA-1, 30 seconds, 6 digits, which every authenticator app supports. */
export const totpStep = (now = Date.now()): number => Math.floor(now / 30_000);
export function totp(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest(), offset = mac[19] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** One step of clock difference either way. A step that was already used is never accepted again. */
export function matchTotp(secret: Buffer, typed: string, lastStep: number, now = Date.now()): number | null {
  const code = normalCode(typed);
  if (!/^\d{6}$/.test(code)) return null;
  for (const step of [totpStep(now), totpStep(now) - 1, totpStep(now) + 1]) if (step > lastStep && timingSafeEqual(Buffer.from(totp(secret, step)), Buffer.from(code))) return step;
  return null;
}
function key(): Buffer {
  const value = process.env.IDENTITY_MFA_KEY ?? '';
  if (!/^[a-f0-9]{64}$/.test(value)) throw new ServiceUnavailableException('Two-step sign-in is not configured');
  return Buffer.from(value, 'hex');
}
export function seal(secret: Buffer, userId: string): string {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(userId));
  const body = Buffer.concat([cipher.update(secret), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map(part => part.toString('base64url')).join('.');
}
export function unseal(box: string, userId: string): Buffer {
  const [iv, tag, body] = box.split('.').map(part => Buffer.from(part, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(userId)).setAuthTag(tag);
  try { return Buffer.concat([cipher.update(body), cipher.final()]); } catch { throw new ServiceUnavailableException('Two-step sign-in is not configured'); }
}
