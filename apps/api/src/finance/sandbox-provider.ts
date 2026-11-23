import { createHmac, timingSafeEqual } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { assertSandboxFinance } from './gate';

const provider = 'TAYARAK_SIGNED_MOCK_V1' as const;
const platform = 'TAYARAK_SANDBOX_PLATFORM';
const directions = {
 RIDER_TO_MERCHANT: ['RIDER', 'MERCHANT_BRANCH'],
 CUSTOMER_TO_MERCHANT: ['CUSTOMER', 'MERCHANT_BRANCH'],
 CUSTOMER_TO_RIDER: ['CUSTOMER', 'RIDER'],
 CUSTOMER_TO_PLATFORM: ['CUSTOMER', 'PLATFORM'],
} as const;
type MockFlow = keyof typeof directions;
type Party = 'CUSTOMER' | 'RIDER' | 'MERCHANT_BRANCH' | 'PLATFORM';
export type SandboxProviderEvent = Readonly<{
 version: 1; provider: typeof provider; eventId: string; intentId: string; claimId: string;
 purpose: 'GOODS_PRINCIPAL'; flow: MockFlow; amountPiasters: number; currency: 'EGP';
 payerKind: Party; payerId: string; payeeKind: Party; payeeId: string;
 outcome: 'CONFIRMED'; occurredAt: string; isSandbox: true;
}>;
export class InvalidSandboxProviderEvent extends Error {
 constructor() { super('Invalid sandbox provider event'); this.name = 'InvalidSandboxProviderEvent'; }
}
const invalid = (): never => { throw new InvalidSandboxProviderEvent(); };
const identifier = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);

/** Verifies only this app's synthetic protocol. It does not resolve identities,
 * consume/replay an event, confirm a claim, or write any financial state.
 * The future consumer MUST bind the returned fields to current persisted consent,
 * claim and counterparties under locks and atomically store an event receipt.
 */
export function verifySandboxProviderEvent(rawBody: Buffer, signature: string, now = new Date()): SandboxProviderEvent {
 assertSandboxFinance(true);
 const secret = process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY;
 if (process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED !== 'true' || !secret || !/^[a-f0-9]{64}$/.test(secret)) throw new ServiceUnavailableException('Sandbox provider disabled');
 if (!Buffer.isBuffer(rawBody) || rawBody.length < 1 || rawBody.length > 4096 || typeof signature !== 'string' || !/^v1=[a-f0-9]{64}$/.test(signature) || !(now instanceof Date) || !Number.isFinite(now.getTime())) invalid();
 const expected = createHmac('sha256', Buffer.from(secret, 'hex')).update(rawBody).digest();
 if (!timingSafeEqual(expected, Buffer.from(signature.slice(3), 'hex'))) invalid();
 let body: unknown;
 try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody)); } catch { invalid(); }
 if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
 const b = body as Record<string, unknown>;
 if (b.version !== 1 || b.provider !== provider || b.isSandbox !== true || b.currency !== 'EGP' || b.purpose !== 'GOODS_PRINCIPAL' || b.outcome !== 'CONFIRMED' || typeof b.eventId !== 'string' || !/^sandbox_event_[A-Za-z0-9_-]{16,80}$/.test(b.eventId) || !identifier(b.intentId) || !identifier(b.claimId) || !identifier(b.payerId) || !identifier(b.payeeId) || typeof b.flow !== 'string' || !Object.hasOwn(directions, b.flow) || !Number.isSafeInteger(b.amountPiasters) || (b.amountPiasters as number) < 1 || (b.amountPiasters as number) > 2147483647) invalid();
 const flow = b.flow as MockFlow;
 const [payerKind, payeeKind] = directions[flow];
 if (b.payerKind !== payerKind || b.payeeKind !== payeeKind || (payeeKind === 'PLATFORM' && b.payeeId !== platform) || (payeeKind !== 'PLATFORM' && b.payeeId === platform) || b.payerId === platform || b.payerId === b.payeeId) invalid();
 if (typeof b.occurredAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(b.occurredAt)) invalid();
 const occurredAt = b.occurredAt as string, time = new Date(occurredAt);
 if (!Number.isFinite(time.getTime()) || time.toISOString() !== occurredAt || now.getTime() - time.getTime() > 300_000 || time.getTime() - now.getTime() > 30_000) invalid();
 // Exact canonical wire encoding forbids duplicate/unknown keys, reordered keys,
 // whitespace aliases, ambiguous numeric encodings and escaped-identifier aliases.
 const event: SandboxProviderEvent = {
  version: 1, provider, eventId: b.eventId as string, intentId: b.intentId as string, claimId: b.claimId as string,
  purpose: 'GOODS_PRINCIPAL', flow, amountPiasters: b.amountPiasters as number, currency: 'EGP',
  payerKind, payerId: b.payerId as string, payeeKind, payeeId: b.payeeId as string,
  outcome: 'CONFIRMED', occurredAt, isSandbox: true,
 };
 if (!rawBody.equals(Buffer.from(JSON.stringify(event), 'utf8'))) invalid();
 return Object.freeze(event);
}
