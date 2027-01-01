import { BadRequestException, ConflictException } from '@nestjs/common';
import { ClinicAppointmentStatus as Status, ClinicBookingSource, ClinicVisitType, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { FollowUp, followUpOn, goesBefore, openingOf, passedTurns } from '../domain/clinic';
import { Principal } from '../identity/identity';
import { serverGate, switchedOff } from '../management/region-services';
import { requestOrigin } from '../request-context';
import { integer, text } from '../validation';

/** What the clinic's desk (clinics.ts), the customer's app (doctors.ts) and Tayarak's staff (clinic-admin.ts) share. */
export type Tx = Prisma.TransactionClient;
export type Db = Tx | PrismaService;
export const OPEN: Status[] = ['REQUESTED', 'CONFIRMED', 'ARRIVED', 'IN_PROGRESS'];
/** Asked to come and not here yet: these are told, or called, when the day closes or the doctor is late. */
export const COMING: Status[] = ['REQUESTED', 'CONFIRMED'];
export const include = { hours: { select: { weekday: true, openMinute: true, closeMinute: true } } } satisfies Prisma.ClinicInclude;
export type Clinic = Prisma.ClinicGetPayload<{ include: typeof include }>;

export const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
export const dayText = (date: Date) => date.toISOString().slice(0, 10);
export const id = (value: unknown, name: string) => text(value, name, 64);
/** The short number of a booking that people read out. */
export const bookingCode = (appointmentId: string) => appointmentId.slice(-6).toUpperCase();
export const choice = <T extends string>(value: unknown, options: Record<string, T>, name: string): T => {
  const found = Object.values(options).find(option => option === value);
  if (!found) throw new BadRequestException(`Invalid ${name}`);
  return found;
};
export const between = (value: unknown, name: string, min: number, max: number): number => {
  const number = integer(value, name, min);
  if (number > max) throw new BadRequestException(`Invalid ${name}`);
  return number;
};
/** A person's name as it is kept everywhere: one line, single spaces, so the same name is the same text. */
export const personName = (value: unknown) => { const name = text(value, 'name', 80).replace(/\s+/g, ' ').trim(); if (!name) throw new BadRequestException('Invalid name'); return name; };
export const yearOfBirth = (value: unknown) => between(value, 'birthYear', new Date().getUTCFullYear() - 130, new Date().getUTCFullYear());
export const ageOn = (day: string, birthYear: number | null) => birthYear === null ? null : Math.max(0, Number(day.slice(0, 4)) - birthYear);

/** CLINICS_ENABLED, the region's switch and the region itself: all three open before anybody new is booked. */
export async function clinicsOpen(db: PrismaService, regionId: string): Promise<boolean> {
  return serverGate('CLINICS', regionId).open && !await switchedOff(db, regionId, 'CLINICS') && !!await db.region.findFirst({ where: { id: regionId, isActive: true }, select: { id: true } });
}
export const dayRow = (db: Db, clinicId: string, day: string) => db.clinicDay.findUnique({ where: { clinicId_day: { clinicId, day: dateOf(day) } } });

export type LastExam = { lastExamDay: string | null; followUp: FollowUp };
/**
 * Each patient's last finished examination here, and whether `day` may be its follow-up. `bookedById`: only examinations
 * that this customer booked in the app count, so nobody learns from the app of a visit that they did not book.
 * `except`: an appointment that is being changed and must not count against itself.
 */
export async function lastExams(db: Db, clinic: Clinic, patientIds: string[], day: string, only: { bookedById?: string; except?: string } = {}): Promise<Map<string, LastExam>> {
  const exams = await db.clinicAppointment.findMany({ where: { clinicId: clinic.id, patientId: { in: patientIds }, visitType: 'EXAM', status: 'COMPLETED', day: { lte: dateOf(day) }, ...(only.bookedById ? { bookedById: only.bookedById } : {}) },
    distinct: ['patientId'], orderBy: [{ patientId: 'asc' }, { day: 'desc' }, { turnNumber: 'desc' }], select: { id: true, day: true, patientId: true } });
  const used = new Map((await db.clinicAppointment.groupBy({ by: ['followsId'], where: { followsId: { in: exams.map(exam => exam.id) }, status: { notIn: ['CANCELLED', 'NO_SHOW'] }, ...(only.except ? { id: { not: only.except } } : {}) }, _count: true })).map(row => [row.followsId, row._count]));
  const byPatient = new Map(exams.map(exam => [exam.patientId, exam]));
  return new Map(patientIds.map(patientId => {
    const exam = byPatient.get(patientId);
    return [patientId, { lastExamDay: exam ? dayText(exam.day) : null, followUp: followUpOn(day, exam ? { id: exam.id, day: dayText(exam.day) } : null, exam ? used.get(exam.id) ?? 0 : 0, clinic) }];
  }));
}
export const lastExam = async (db: Db, clinic: Clinic, patientId: string, day: string, only?: { bookedById?: string; except?: string }) => (await lastExams(db, clinic, [patientId], day, only)).get(patientId)!;
export function priceOf(clinic: Clinic, visitType: ClinicVisitType, urgent = false): number {
  if (!urgent) return visitType === 'EXAM' ? clinic.examPricePiasters : clinic.followUpPricePiasters;
  if (visitType !== 'EXAM') throw new BadRequestException('Only an examination is urgent');
  if (clinic.urgentPricePiasters === null) throw new ConflictException('This clinic has no urgent examination');
  return clinic.urgentPricePiasters;
}

/**
 * Every change to any clinic waits for the one before it on this server. Two clinics share no row, but they share the index
 * pages of small tables, and PostgreSQL then sends one of two strangers away ("Concurrent change"): three customers who
 * booked three different doctors at the same moment were enough. A change takes some milliseconds, so the wait is not felt.
 */
export const inLine = { turn: ['clinics'] };
/** What takes a place of the day. Somebody who did not come left theirs to another. */
export const TAKES_A_PLACE = { notIn: ['CANCELLED', 'NO_SHOW'] as Status[] };
/** How many a new turn of this day waits for. */
export async function aheadOf(db: Db, clinicId: string, day: string): Promise<number> {
  const rows = await db.clinicAppointment.findMany({ where: { clinicId, day: dateOf(day), status: { in: [...OPEN, 'COMPLETED'] } }, select: { turnNumber: true, status: true, urgent: true } }), passed = passedTurns(rows);
  return rows.filter(row => OPEN.includes(row.status) && !passed.has(row.turnNumber)).length;
}
/** The day takes people: it has hours, nobody closed it, and one more fits. `over`: one more than the day holds. */
export async function room(tx: Tx, clinic: Clinic, day: string, over = false) {
  if (!openingOf(day, clinic.hours)) throw new ConflictException('The clinic does not work on this day');
  if ((await dayRow(tx, clinic.id, day))?.closedAt) throw new ConflictException('The clinic is closed on this day');
  if (!over && await tx.clinicAppointment.count({ where: { clinicId: clinic.id, day: dateOf(day), status: TAKES_A_PLACE } }) >= clinic.dailyCapacity) throw new ConflictException('The day is full');
}
/** Gives the next turn of the day. The number is spent even when the booking is cancelled later. */
export async function giveTurn(tx: Tx, user: Principal, data: { clinicId: string; day: string; patientId: string; visitType: ClinicVisitType; urgent?: boolean; pricePiasters: number; fullPricePiasters?: number | null; source: ClinicBookingSource; status: Status; followsId: string | null; bookedById?: string; movedFromId?: string }, action: string) {
  const { day, ...rest } = data, date = dateOf(day);
  const { lastTurn } = await tx.clinicDay.upsert({ where: { clinicId_day: { clinicId: data.clinicId, day: date } }, create: { clinicId: data.clinicId, day: date, lastTurn: 1 }, update: { lastTurn: { increment: 1 } }, select: { lastTurn: true } });
  const row = await tx.clinicAppointment.create({ data: { ...rest, day: date, turnNumber: lastTurn, arrivedAt: data.status === 'ARRIVED' ? new Date() : null }, select: { id: true } });
  await event(tx, row.id, action, null, data.status, user);
  return { id: row.id, turnNumber: lastTurn };
}
export const event = (tx: Tx, appointmentId: string, action: string, fromStatus: Status | null, toStatus: Status, user: Principal) => tx.clinicAppointmentEvent.create({ data: { appointmentId, action, fromStatus, toStatus, actorId: user.id } });
export const audit = (tx: Tx, user: Principal, action: string, clinicId: string, detailJson: Prisma.InputJsonObject) => tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'Clinic', entityId: clinicId, detailJson } });

type Notice = { appointmentId: string | null; recipientId: string; kind: string; messageId: string };
export async function notify(tx: Tx, clinicId: string, notices: Notice[]) {
  if (notices.length) await tx.clinicNotice.createMany({ data: notices.map(notice => ({ ...notice, clinicId })), skipDuplicates: true });
}
/** To the customer who booked it in the app; a booking of the desk has nobody to tell. */
export const tellBooker = (tx: Tx, clinicId: string, kind: string, rows: { id: string; bookedById: string | null }[], turn: string) =>
  notify(tx, clinicId, rows.flatMap(row => row.bookedById ? [{ appointmentId: row.id, recipientId: row.bookedById, kind, messageId: `${kind}:${row.id}:${turn}` }] : []));
/** To everybody who works at the clinic now. */
export async function tellDesk(tx: Tx, clinicId: string, kind: string, appointmentId: string) {
  const members = await tx.clinicMember.findMany({ where: { clinicId, isActive: true, user: { isActive: true } }, select: { userId: true } });
  await notify(tx, clinicId, members.map(member => ({ appointmentId, recipientId: member.userId, kind, messageId: `${kind}:${appointmentId}` })));
}
/** Two people or fewer before a turn, while the doctor works: its customer hears it once. Nobody is counted who was passed already. */
export async function tellNear(tx: Tx, clinicId: string, day: string) {
  const rows = await tx.clinicAppointment.findMany({ where: { clinicId, day: dateOf(day), status: { in: [...OPEN, 'COMPLETED'] } }, orderBy: { turnNumber: 'asc' }, select: { id: true, turnNumber: true, status: true, urgent: true, bookedById: true } }), passed = passedTurns(rows);
  if (!rows.some(row => row.status === 'IN_PROGRESS')) return;
  await tellBooker(tx, clinicId, 'CLINIC_TURN_NEAR', rows.filter(row => row.status !== 'IN_PROGRESS' && row.status !== 'COMPLETED' && !passed.has(row.turnNumber)).sort((a, b) => goesBefore(a, b) ? -1 : 1).slice(0, 3).filter(row => row.status !== 'REQUESTED'), 'once');
}
