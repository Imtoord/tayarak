import { ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit } from './identity';

/**
 * Sends a phone code. No SMS company is contracted (owner decision D5), so the only senders are:
 * - none, the default everywhere: the code routes answer 503 and nothing is counted or stored;
 * - the simulator, only with IDENTITY_SANDBOX_SMS_ENABLED=true, NODE_ENV=test and a `_test` database. It sends nothing,
 *   and the code is returned in the answer so the test apps can show it.
 * A provider adapter implements this interface; it must never put the code in the answer.
 */
export interface SmsSender {
  readonly delivery: 'SIMULATED' | 'SMS';
  send(phone: string, text: string): Promise<void>;
}

export function simulatedSms(): boolean {
  try { return process.env.IDENTITY_SANDBOX_SMS_ENABLED === 'true' && process.env.NODE_ENV === 'test' && new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'); } catch { return false; }
}
const simulator: SmsSender = { delivery: 'SIMULATED', async send() { /* sends nothing */ } };
/** The sender for this request, or null when phone messages are off. */
export const smsSender = (): SmsSender | null => simulatedSms() ? simulator : null;

/** Messages go to Egyptian mobile numbers only: +20 1 and nine more digits. Premium and foreign numbers are the usual target of SMS pumping. */
export const smsReachable = (phone: string): boolean => /^\+201\d{9}$/.test(phone);
/** A block of 10,000 consecutive numbers: pumping attacks walk through number ranges. */
export const smsPrefix = (phone: string): string => phone.slice(0, -4);

const hour = 3600, day = 86_400;
const perAddress = new AttemptLimit('sms:address', 10, 'Too many codes from this address; try again later', 429, hour);
const perPrefix = new AttemptLimit('sms:prefix', 10, 'Too many codes for these numbers; try again later', 429, hour);

/** SMS_DAILY_LIMIT: the most codes sent in 24 hours across the whole service, default 1000. A value that is not a whole number from 1 to 1,000,000 turns sending off. */
export function smsDailyLimit(): number {
  const raw = process.env.SMS_DAILY_LIMIT?.trim();
  const value = raw ? Number(raw) : 1000;
  if (!/^\d{1,7}$/.test(raw || '1000') || !Number.isSafeInteger(value) || value < 1 || value > 1_000_000) throw new ServiceUnavailableException('Phone messages are not configured correctly');
  return value;
}

/**
 * SMS-pumping protection, counted in PostgreSQL so it holds across API instances: per address and per number block
 * (10 an hour each), and one daily cap for the whole service. The per-phone limits (one a minute, five an hour) are in
 * AccountService.sendCode. Every request that reaches the sender counts, even if a later check refuses it.
 */
export async function smsAllowance(db: PrismaService, phone: string, ip: string): Promise<void> {
  await perAddress.hit(db, ip);
  await perPrefix.hit(db, smsPrefix(phone));
  await new AttemptLimit('sms:all', smsDailyLimit(), 'Phone codes are paused for today; try again later', 503, day).hit(db, 'all');
}
