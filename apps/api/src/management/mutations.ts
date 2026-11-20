import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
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
  async run(actor: Principal, key: unknown, operation: string, body: unknown, work: (tx: Prisma.TransactionClient) => Promise<unknown>) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Idempotency-Key must contain 8–128 letters, digits, _ or -');
    const fingerprint = createHash('sha256').update(operation + canonical(body)).digest('hex');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.db.$transaction(async tx => {
          const receipt = await tx.mutationReceipt.findUnique({ where: { actorId_key: { actorId: actor.id, key } } });
          if (receipt) {
            if (receipt.fingerprint !== fingerprint) throw new ConflictException('Idempotency key reused for different input');
            return receipt.result;
          }
          const result = JSON.parse(JSON.stringify(await work(tx))) as Prisma.InputJsonValue;
          await tx.mutationReceipt.create({ data: { actorId: actor.id, key, fingerprint, result } });
          return result;
        }, { isolationLevel: 'Serializable' });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (['P2034', 'P2002'].includes(error.code) && attempt < 2) continue;
          if (error.code === 'P2002') throw new ConflictException('Resource already exists');
          if (error.code === 'P2003') throw new BadRequestException('Invalid related resource');
          if (error.code === 'P2034') throw new ConflictException('Concurrent change; retry with the same idempotency key');
        }
        throw error;
      }
    }
    throw new ConflictException();
  }
}
