import { Prisma } from '@prisma/client';
export async function freezeForCancellation(tx: Prisma.TransactionClient, orderId: string, actorId: string) {
  const job = await tx.dispatchJob.findUnique({ where: { orderId } });
  if (job) {
    await tx.dispatchJob.update({ where: { id: job.id }, data: { state: 'FROZEN', version: { increment: 1 } } });
    await tx.dispatchOffer.updateMany({ where: { jobId: job.id, state: 'OFFERED' }, data: { state: 'REVOKED' } });
    await tx.dispatchEvent.create({ data: { jobId: job.id, actorId, action: 'CANCELLATION_FROZEN', detail: { orderId } } });
  }
  const assignment = await tx.dispatchAssignment.findUnique({ where: { orderId } });
  if (assignment?.active) await tx.dispatchRoute.update({ where: { id: assignment.routeId }, data: { isFrozen: true, version: { increment: 1 } } });
}
