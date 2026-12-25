import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { calendarDay, text } from '../validation';

/** The week (from `weekStart`, 0 = Sunday) or the calendar month a statement covers, in Africa/Cairo time. This week when neither is asked for. */
export async function statementPeriod(db: Pick<Prisma.TransactionClient, '$queryRaw'>, input: { weekOf?: unknown; monthOf?: unknown }, weekStart: number): Promise<{ start: Date; end: Date }> {
  if (input.weekOf !== undefined && input.monthOf !== undefined) throw new BadRequestException('Ask for a week or a month, not both');
  if (input.monthOf !== undefined) {
    const monthOf = text(input.monthOf, 'monthOf', 7);
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(monthOf)) throw new BadRequestException('monthOf must be YYYY-MM');
    const [month] = await db.$queryRaw<{ start: Date; end: Date }[]>`
      SELECT (d::timestamp AT TIME ZONE 'Africa/Cairo') AS start, ((d + interval '1 month')::timestamp AT TIME ZONE 'Africa/Cairo') AS "end"
      FROM (SELECT (${monthOf} || '-01')::date AS d) s`;
    return month;
  }
  const weekOf = input.weekOf === undefined ? new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }) : calendarDay(input.weekOf, 'weekOf');
  const [week] = await db.$queryRaw<{ start: Date; end: Date }[]>`
    SELECT (d::timestamp AT TIME ZONE 'Africa/Cairo') AS start, ((d + 7)::timestamp AT TIME ZONE 'Africa/Cairo') AS "end"
    FROM (SELECT ${weekOf}::date - ((extract(dow FROM ${weekOf}::date)::int - ${weekStart}::int + 7) % 7) AS d) s`;
  return week;
}
