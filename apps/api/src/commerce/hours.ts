import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { branchOpenState, HoursClosure, HoursInterval } from '../domain/branch-hours';
import { scheduledRules } from './scheduled-config';

/** What the opening state of a branch needs: its weekly rows and the closures that can still matter (at most 50 are
 * ever active, and the latest-ending come first, so a long history of old closures never loads). */
export const hoursInclude = {
  hours: { select: { weekday: true, openMinute: true, closeMinute: true } },
  closures: { where: { removedAt: null }, select: { startsAt: true, endsAt: true }, orderBy: { endsAt: 'desc' as const }, take: 50 },
} satisfies Prisma.VendorBranchInclude;
export const hoursSelect = hoursInclude satisfies Prisma.VendorBranchSelect;
export const MAX_ACTIVE_CLOSURES = 50;

type HoursBranch = { isActive: boolean; hours: HoursInterval[]; closures: HoursClosure[] };
export const openState = (branch: HoursBranch, now = new Date()) => branchOpenState({ isActive: branch.isActive, intervals: branch.hours, closures: branch.closures, now });
/** For listings: the branch without its hours rows, with what a customer needs to see. */
export function withOpen<T extends HoursBranch>(branch: T, now = new Date()) {
  const { hours, closures, ...rest } = branch;
  const state = openState(branch, now);
  return { ...rest, openNow: state.open, nextOpensAt: state.nextOpensAt };
}
/** A shop that is on, but shut by its weekly hours or a closure, refuses new baskets and orders with a clear 409.
 * (A shop that switched itself off is refused by the older availability rule.) Orders already taken are not touched. */
export function assertBranchOpen(branch: HoursBranch, now = new Date()): void {
  if (!branch.isActive) return;
  const state = openState(branch, now);
  if (!state.open) throw new ConflictException(`This shop is closed now${state.nextOpensAt ? `; it opens again at ${state.nextOpensAt.toISOString()}` : ''}`);
}

/** Whether a customer may put this branch in a basket and price it: open now, or, while scheduled orders are on (F10.7),
 * opening again within the days a customer may book ahead. Ordering for now still needs it open (assertBranchOpen). */
export function orderable(branch: HoursBranch, now = new Date()): boolean {
  const state = openState(branch, now);
  if (state.open) return true;
  const rules = scheduledRules().rules;
  return !!rules && !!state.nextOpensAt && state.nextOpensAt.getTime() <= now.getTime() + rules.maxDaysAhead * 86_400_000;
}
export function assertBranchOrderable(branch: HoursBranch, now = new Date()): void {
  if (!orderable(branch, now)) assertBranchOpen(branch, now);
}
