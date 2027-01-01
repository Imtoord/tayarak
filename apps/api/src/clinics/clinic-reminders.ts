import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { clinicDay, DAY_STARTS_AT, instantOf, openingOf, remindAt } from '../domain/clinic';

/**
 * «حجز الدكتور النهارده»: forgetting is the first reason why people miss a doctor, and a booking may be two weeks old.
 * Whoever booked in the app on an earlier day is told once, on the day, some hours before the clinic opens (remindAt).
 * Run by the push worker; it imports nothing of the clinic module (clinic-notices.ts says why).
 */
export async function remindToday(db: PrismaService | Prisma.TransactionClient, now = new Date()): Promise<number> {
  const day = clinicDay(now), on = new Date(`${day}T00:00:00Z`);
  const rows = await db.clinicAppointment.findMany({ where: { day: on, status: { in: ['REQUESTED', 'CONFIRMED'] }, bookedById: { not: null }, createdAt: { lt: instantOf(day, DAY_STARTS_AT) }, notices: { none: { kind: 'CLINIC_TODAY' } }, clinic: { days: { none: { day: on, closedAt: { not: null } } } } },
    orderBy: { createdAt: 'asc' }, take: 1000, select: { id: true, clinicId: true, bookedById: true, clinic: { select: { hours: { select: { weekday: true, openMinute: true, closeMinute: true } } } } } });
  const due = rows.filter(row => { const opening = openingOf(day, row.clinic.hours); return !!opening && now >= remindAt(day, opening.opensAt) && now < opening.closesAt; });
  if (!due.length) return 0;
  return (await db.clinicNotice.createMany({ data: due.map(row => ({ clinicId: row.clinicId, appointmentId: row.id, recipientId: row.bookedById!, kind: 'CLINIC_TODAY', messageId: `CLINIC_TODAY:${row.id}` })), skipDuplicates: true })).count;
}
