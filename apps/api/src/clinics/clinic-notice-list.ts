import { Prisma } from '@prisma/client';
import { NoticeCursor, noticePage, NoticeRow } from '../chat/chat-common';
import type { Principal } from '../identity/identity';
import { clinicNoticeTitles } from './clinic-notices';

/** Clinic notices in the one notice list (ChatService.notifications), for an app that asks for them with ?clinics=1. */
type Tx = Prisma.TransactionClient;
type Row = { clinicId: string; appointmentId: string | null; createdAt: Date };

/** The person's name is only inside the app, never on the alert of a phone (clinic-notices.ts). */
export async function clinicNotices(tx: Tx, actor: Principal, cursor: NoticeCursor | null): Promise<NoticeRow[]> {
  const rows = await tx.clinicNotice.findMany({ ...noticePage(actor.id, cursor), include: { appointment: { select: { patient: { select: { name: true } } } } } });
  return rows.map(row => ({ id: row.id, createdAt: row.createdAt, show: async () => await mayOpen(tx, actor, row) ? { id: row.id, kind: row.kind, resourceType: 'CLINIC', isSandbox: false, title: clinicNoticeTitles[row.kind] ?? 'في تحديث على حجز الدكتور', doctorBookingId: row.appointmentId, personName: row.appointment?.patient.name ?? null, read: !!row.readAt, createdAt: row.createdAt } : null }));
}
export const clinicNoticeCursor = (tx: Tx, actor: Principal, id: string) => tx.clinicNotice.findFirst({ where: { id, recipientId: actor.id }, select: { id: true, createdAt: true } });
/** Marks one clinic notice read; false when it is not this person's, or they may no longer open what it is about. */
export async function readClinicNotice(tx: Tx, actor: Principal, id: string) {
  const row = await tx.clinicNotice.findFirst({ where: { id, recipientId: actor.id } });
  if (!row || !await mayOpen(tx, actor, row)) return false;
  await tx.clinicNotice.updateMany({ where: { id, recipientId: actor.id, readAt: null }, data: { readAt: new Date() } });
  return true;
}
/** The customer who booked it, or somebody who still works at the clinic. */
async function mayOpen(tx: Tx, actor: Principal, row: Row): Promise<boolean> {
  if (row.createdAt.getTime() <= Date.now() - 24 * 3600000) return false;
  if (actor.role === 'MERCHANT') return !!await tx.clinicMember.count({ where: { clinicId: row.clinicId, userId: actor.id, isActive: true, user: { isActive: true } } });
  return !!row.appointmentId && !!await tx.clinicAppointment.count({ where: { id: row.appointmentId, bookedById: actor.id } });
}
