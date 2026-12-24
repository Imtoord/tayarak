import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Two transactions got in each other's way and PostgreSQL rolled one of them back whole: a serialization failure (40001)
 * or a deadlock (40P01). The same work may simply run again. Prisma gives such an error three shapes: its own P2034, a
 * P2010 with the SQLSTATE when a raw query met it, and an "unknown request error" that carries only the server's text when
 * an ordinary query met a deadlock.
 */
export function writeConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code === 'P2034' || (error.code === 'P2010' && ['40001', '40P01'].includes(String(error.meta?.code)));
  return error instanceof Prisma.PrismaClientUnknownRequestError && /PostgresError \{ code: "(?:40001|40P01)"/.test(error.message);
}

/**
 * The answer when a request did not get its turn in time: nothing was saved, and the same request may be sent again.
 * 429 and never 503, which the apps and the portal read as "this service is not open". Both know these words
 * (tayarak_api.dart, refusals.mjs).
 */
export const busy = (message: 'Busy; try again' | 'Too many people are ordering this now; retry shortly' | 'The server is busy and nothing was saved; try again with the same idempotency key') => new HttpException(message, 429);
