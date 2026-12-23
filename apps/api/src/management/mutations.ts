import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { errorSummary } from '../logger';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

const attempts = 8, longestQueue = 200, turns = new Map<string, Promise<void>>(), waiting = new Map<string, number>();
/** Buyers of one product wait for each other here instead of colliding in the database. It only avoids
 * useless retries: with several servers the database still decides who gets the last piece. */
async function inTurn<T>(keys: string[], work: () => Promise<T>): Promise<T> {
  const release: (() => void)[] = [];
  if (keys.some(key => (waiting.get(key) ?? 0) >= longestQueue)) throw new ServiceUnavailableException('Too many people are ordering this now; retry shortly');
  try {
    // One order everywhere, so two carts with the same products never wait for each other forever.
    for (const key of [...new Set(keys)].sort()) {
      const before = turns.get(key); let done!: () => void;
      const mine = new Promise<void>(resolve => { done = resolve; });
      turns.set(key, mine); waiting.set(key, (waiting.get(key) ?? 0) + 1);
      release.push(() => { done(); if (turns.get(key) === mine) turns.delete(key); const left = waiting.get(key)! - 1; if (left) waiting.set(key, left); else waiting.delete(key); });
      await before;
    }
    return await work();
  } finally { for (const step of release) step(); }
}
/** `ownRows`: the work changes only the actor's own rows and checks their version, so unrelated people never conflict. */
type Options = { ownRows?: boolean; turn?: string[] };

@Injectable()
export class Mutations {
  private readonly logger = new Logger('Mutations');
  constructor(private readonly db: PrismaService) {}
  async replay(actor: Principal, key: unknown, operation: string, body: unknown) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
    const receipt = await this.db.mutationReceipt.findUnique({ where: { actorId_key: { actorId: actor.id, key } } });
    if (!receipt) return null;
    if (receipt.fingerprint !== createHash('sha256').update(operation + canonical(body)).digest('hex')) throw new ConflictException('Idempotency key reused for different input');
    return receipt.result;
  }
  async run(actor: Principal, key: unknown, operation: string, body: unknown, work: (tx: Prisma.TransactionClient) => Promise<unknown>, { ownRows = false, turn = [] }: Options = {}) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Idempotency-Key must contain 8–128 letters, digits, _ or -');
    const fingerprint = createHash('sha256').update(operation + canonical(body)).digest('hex');
    // Serialize identical actor/key requests before they execute business writes.
    // Exact keys still live in the receipt; a hash collision only adds waiting.
    const lock = BigInt.asIntN(64, BigInt('0x' + createHash('sha256').update(`${actor.id}:${key}`).digest('hex').slice(0, 16)));
    return inTurn(turn, async () => { for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        return await this.db.$transaction(async tx => {
          await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${lock})`;
          const receipt = await tx.mutationReceipt.findUnique({ where: { actorId_key: { actorId: actor.id, key } } });
          if (receipt) {
            if (receipt.fingerprint !== fingerprint) throw new ConflictException('Idempotency key reused for different input');
            return receipt.result;
          }
          const result = JSON.parse(JSON.stringify(await work(tx))) as Prisma.InputJsonValue;
          // The session was read before this transaction. A disabled or changed account must not finish a waiting write.
          const [current] = await tx.$queryRaw<{ allowed: boolean }[]>`SELECT "isActive" AND role::text=${actor.role} AS allowed FROM "User" WHERE id=${actor.id} FOR SHARE`;
          if (!current?.allowed) throw new ForbiddenException('Current account authority required');
          await tx.mutationReceipt.create({ data: { actorId: actor.id, key, fingerprint, result } });
          return result;
        }, { isolationLevel: ownRows ? 'RepeatableRead' : 'Serializable', maxWait: 5000, timeout: 15000 });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          // PostgreSQL serialization failures from explicit row-lock queries
          // are wrapped as P2010/SQLSTATE 40001 rather than Prisma's P2034.
          const serialization = error.code === 'P2034' || (error.code === 'P2010' && ['40001', '40P01'].includes(String(error.meta?.code)));
          if ((serialization || error.code === 'P2002') && attempt < attempts - 1) {
            // Random pauses, so that many buyers of one product do not collide again at the same moment.
            await new Promise(resolve => setTimeout(resolve, (0.5 + Math.random()) * Math.min(400, 20 * 2 ** attempt)));
            continue;
          }
          if (error.code === 'P2002') throw new ConflictException('Resource already exists');
          if (error.code === 'P2003') throw new BadRequestException('Invalid related resource');
          if (serialization) throw new ConflictException('Concurrent change; retry with the same idempotency key');
          // Under load no connection was free in time, or the work took longer than it may. PostgreSQL rolled all of it
          // back, the receipt included, so the same request may simply be sent again.
          if (error.code === 'P2028' || error.code === 'P2024') {
            this.logger.warn({ event: 'mutation.no-time', ...errorSummary(error) });
            throw new ServiceUnavailableException('The server is busy and nothing was saved; try again with the same idempotency key');
          }
        }
        throw error;
      }
    }
    throw new ConflictException(); });
  }
}
