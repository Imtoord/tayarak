import { BadRequestException, Logger } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';
import { PrismaService } from '../database/prisma.service';
import { text } from '../validation';
import { emailDailyLimit, emailProblems } from './email-config';
import { AttemptLimit } from './identity';

/**
 * Sends account messages by email. EMAIL_PROVIDER: unset or `disabled` (default) sends nothing and the code routes
 * answer 503; `smtp` sends over TLS through any mailbox or mail service; `fake` keeps messages in memory for tests.
 * Neither the code nor the address is ever logged or put in an answer.
 */
export type Email = { to: string; subject: string; text: string };
export const fakeInbox: Email[] = [];
let cached: { key: string; transport: Transporter } | undefined;

export const emailReady = (env = process.env): boolean => ['smtp', 'fake'].includes(env.EMAIL_PROVIDER?.trim() ?? '') && !emailProblems(env).length;

export async function sendEmail(message: Email, env = process.env): Promise<void> {
  if (env.EMAIL_PROVIDER?.trim() === 'fake') { fakeInbox.push(message); return; }
  const host = env.SMTP_HOST!.trim(), port = Number(env.SMTP_PORT?.trim() || 465), user = env.SMTP_USER!.trim(), pass = env.SMTP_PASSWORD!.trim(), key = [host, port, user, pass].join('|');
  // 465 is TLS from the first byte; 587 must upgrade, so a password or a code never crosses in clear.
  if (cached?.key !== key) cached = { key, transport: createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass }, pool: true, maxConnections: 2, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000, disableFileAccess: true, disableUrlAccess: true }) };
  await cached.transport.sendMail({ from: { name: 'طيارك', address: env.EMAIL_FROM!.trim() }, to: message.to, subject: message.subject, text: message.text });
}

const logger = new Logger('Email');
/** For news that must not undo the step it tells about. */
export async function tryEmail(message: Email): Promise<void> {
  if (!emailReady()) return;
  try { await sendEmail(message); } catch (error) { logger.warn({ event: 'email.send.failed', code: (error as { code?: string })?.code ?? 'unknown' }); }
}

/** One plain address, in small letters. The domain's dots are checked; whether it exists, the code shows. */
export function emailAddress(raw: unknown): string {
  const value = text(raw, 'email', 254).toLowerCase();
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(value) || value.includes('..')) throw new BadRequestException('Invalid email');
  return value;
}

const perAddress = new AttemptLimit('email:address', 10, 'Too many codes from this address; try again later', 429, 3600);
export async function emailAllowance(db: PrismaService, ip: string): Promise<void> {
  await perAddress.hit(db, ip);
  await new AttemptLimit('email:all', emailDailyLimit(), 'Email codes are paused for today; try again later', 503, 86_400).hit(db, 'all');
}
