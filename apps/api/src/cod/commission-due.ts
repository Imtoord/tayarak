import { Prisma } from '@prisma/client';

/**
 * Overdue commission (owner decision D4). LIVE_COD_COMMISSION_DUE_DAYS (1–60) is how many days a Rider has to pay the
 * commission accrued on a delivery. There is no default: while it is unset nothing is ever overdue and nobody is
 * blocked. When it is set, a Rider whose oldest unpaid commission is older than that gets no new offers until finance
 * records a payment; deliveries already accepted continue. Nothing is charged, fined or deducted.
 *
 * Payments cover the oldest accruals first. A payment counts once recorded by finance, unless the second staff member
 * disputed it; reversed rows never count.
 */
export function commissionDueDays(env: Record<string, string | undefined> = process.env): number | null {
  const raw = env.LIVE_COD_COMMISSION_DUE_DAYS?.trim();
  if (!raw || !/^\d{1,2}$/.test(raw)) return null;
  const days = Number(raw);
  return days >= 1 && days <= 60 ? days : null;
}
export function commissionDueProblems(env: Record<string, string | undefined> = process.env): string[] {
  const raw = env.LIVE_COD_COMMISSION_DUE_DAYS;
  if (raw === undefined || raw.trim() === '') return [];
  return commissionDueDays(env) === null ? ['LIVE_COD_COMMISSION_DUE_DAYS must be a whole number of days from 1 to 60, or unset (nothing is ever overdue)'] : [];
}

export type CommissionDue = { dueDays: number | null; oldestUnpaidAt: Date | null; overdue: boolean };

export async function commissionDue(db: Prisma.TransactionClient, riderId: string): Promise<CommissionDue> {
  const dueDays = commissionDueDays();
  const [row] = await db.$queryRaw<{ oldest: Date | null }[]>`
    WITH paid AS (
      SELECT coalesce(sum(e."amountPiasters"), 0) AS p FROM "CashLedgerEntry" e LEFT JOIN "CashLedgerAcknowledgement" a ON a."entryId" = e.id
      WHERE e."riderId" = ${riderId} AND e.kind = 'RIDER_COMMISSION_PAYMENT' AND (a.answer IS NULL OR a.answer = 'CONFIRMED')
        AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" x WHERE x."reversalOfId" = e.id)
    ), owed AS (
      SELECT e."occurredAt", sum(e."amountPiasters") OVER (ORDER BY e."occurredAt", e.id) AS cum FROM "CashLedgerEntry" e
      WHERE e."riderId" = ${riderId} AND e.kind = 'RIDER_COMMISSION_ACCRUAL' AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" x WHERE x."reversalOfId" = e.id)
    )
    SELECT min(owed."occurredAt") AS oldest FROM owed, paid WHERE owed.cum > paid.p`;
  const oldest = row?.oldest ?? null;
  return { dueDays, oldestUnpaidAt: oldest, overdue: dueDays !== null && oldest !== null && oldest.valueOf() < Date.now() - dueDays * 86_400_000 };
}
