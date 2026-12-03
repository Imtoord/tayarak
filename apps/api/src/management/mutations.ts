import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

@Injectable()
export class Mutations {
  constructor(private readonly db: PrismaService) {}
  async replay(actor: Principal, key: unknown, operation: string, body: unknown) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
    const receipt = await this.db.mutationReceipt.findUnique({ where: { actorId_key: { actorId: actor.id, key } } });
    if (!receipt) return null;
    if (receipt.fingerprint !== createHash('sha256').update(operation + canonical(body)).digest('hex')) throw new ConflictException('Idempotency key reused for different input');
    return receipt.result;
  }
  async run(actor: Principal, key: unknown, operation: string, body: unknown, work: (tx: Prisma.TransactionClient) => Promise<unknown>) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Idempotency-Key must contain 8–128 letters, digits, _ or -');
    const fingerprint = createHash('sha256').update(operation + canonical(body)).digest('hex');
    // Serialize identical actor/key requests before they execute business writes.
    // Exact keys still live in the receipt; a hash collision only adds waiting.
    const lock = BigInt.asIntN(64, BigInt('0x' + createHash('sha256').update(`${actor.id}:${key}`).digest('hex').slice(0, 16)));
    for (let attempt = 0; attempt < 5; attempt++) {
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
        }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          // PostgreSQL serialization failures from explicit row-lock queries
          // are wrapped as P2010/SQLSTATE 40001 rather than Prisma's P2034.
          const serialization = error.code === 'P2034' || (error.code === 'P2010' && ['40001', '40P01'].includes(String(error.meta?.code)));
          if ((serialization || error.code === 'P2002') && attempt < 4) {
            await new Promise(resolve => setTimeout(resolve, 20 * 2 ** attempt));
            continue;
          }
          if (error.code === 'P2002') throw new ConflictException('Resource already exists');
          if (error.code === 'P2003') throw new BadRequestException('Invalid related resource');
          if (serialization) throw new ConflictException('Concurrent change; retry with the same idempotency key');
        }
        throw error;
      }
    }
    throw new ConflictException();
  }
}
