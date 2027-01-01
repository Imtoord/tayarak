import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { clinicDay } from '../domain/clinic';
import { dateOf, OPEN, Tx } from './clinic-common';

/** The name of a patient whose data is gone; scripts/retention.mjs writes the same one. */
export const erasedPatient = { name: 'مريض محذوف', phone: '', ownPhone: null, birthYear: null, sex: null, personId: null, customerId: null } as const;
/**
 * The clinic's copies of a person who goes away (deleted from «ناسي», or with the whole account). Someone who was at the
 * clinic stays in its own records, without the link, until the retention period ends; someone who never came is erased now.
 */
export async function forgetPatients(tx: Tx, where: { personId: string } | { customerId: string }) {
  const came = { some: { OR: [{ status: { in: ['ARRIVED', 'IN_PROGRESS', 'COMPLETED'] as const } }, { arrivedAt: { not: null } }] } } satisfies Prisma.ClinicAppointmentListRelationFilter;
  await tx.clinicPatient.updateMany({ where: { ...where, erasedAt: null, NOT: { appointments: came } }, data: { ...erasedPatient, erasedAt: new Date() } });
  await tx.clinicPatient.updateMany({ where, data: { personId: null, customerId: null, ownPhone: null } });
}

/** The clinic side of deleting an account (identity/accounts.ts): an open booking first, so no clinic waits for nobody. */
export async function leaveClinics(tx: Tx, customerId: string) {
  if (await tx.clinicAppointment.count({ where: { bookedById: customerId, status: { in: OPEN }, day: { gte: dateOf(clinicDay(new Date())) } } })) throw new ConflictException('Cancel your doctor bookings first');
  await forgetPatients(tx, { customerId });
  await tx.customerPerson.deleteMany({ where: { customerId } });
  await tx.clinicNotice.deleteMany({ where: { recipientId: customerId } });
  // The complaint and its answer stay for the clinic's record; the person's own words do not.
  await tx.clinicComplaint.updateMany({ where: { customerId, body: { not: null } }, data: { body: null } });
}
