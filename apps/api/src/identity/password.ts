import { ServiceUnavailableException } from '@nestjs/common';
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';

/**
 * SEC-15: each hash takes 32 MB and one of libuv's four threads, so many sign-ins at once could stall every other
 * file and crypto call. At most two hashes run at a time; up to 64 more wait their turn, and beyond that the caller
 * gets 503 at once instead of queueing without end. A finished hash hands its slot straight to the next in line.
 */
export const hashSlots = 2, hashQueue = 64;
let running = 0;
const waiting: (() => void)[] = [];
export const hashingLoad = () => ({ running, waiting: waiting.length });
async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (running < hashSlots) running++;
  else {
    if (waiting.length >= hashQueue) throw new ServiceUnavailableException('Busy; try again');
    await new Promise<void>(resolve => waiting.push(resolve));
  }
  try { return await work(); }
  finally { const next = waiting.shift(); if (next) next(); else running--; }
}

function derive(password: string, salt: string): Promise<Buffer> {
  return limited(() => new Promise((resolve, reject) => scrypt(password, salt, 64,
    { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
    (error, key) => error ? reject(error) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 15 || password.length > 128) throw new Error('Password must contain 15–128 characters');
  const salt = randomBytes(16).toString('hex');
  return `scrypt-v1$${salt}$${(await derive(password, salt)).toString('hex')}`;
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const [version, salt, hash] = encoded.split('$');
  if (version !== 'scrypt-v1' || !/^[a-f0-9]{32}$/.test(salt ?? '') || !/^[a-f0-9]{128}$/.test(hash ?? '')) return false;
  return timingSafeEqual(await derive(password, salt), Buffer.from(hash, 'hex'));
}

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
