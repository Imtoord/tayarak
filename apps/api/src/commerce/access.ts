import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { Principal } from '../identity/identity';

/**
 * Owner decision D19: once support confirms a customer refused an order-anything purchase, the customer places no new real
 * order, parcel, ride or request until staff clear the pause (docs/production/ANYTHING_ORDERS.md, "Refused purchases").
 * Signing in, following open orders and answering refunds still work.
 */
export async function assertOrderingOpen(db: Prisma.TransactionClient, userId: string): Promise<void> {
  const row = await db.user.findUnique({ where: { id: userId }, select: { orderingPausedAt: true } });
  if (row?.orderingPausedAt) throw new ConflictException('New orders are paused on this account; contact support');
}
export function customer(user: Principal): void {
  if (user.role !== UserRole.CUSTOMER) throw new ForbiddenException();
}
export async function currentCustomer(db:Prisma.TransactionClient,user:Principal):Promise<void> {
  customer(user);
  if(!await db.user.findFirst({where:{id:user.id,role:UserRole.CUSTOMER,isActive:true},select:{id:true}}))throw new ForbiddenException('Current customer authority required');
}
export function masterOrderScope(user: Principal): Prisma.OrderWhereInput {
  if (user.role === UserRole.CUSTOMER) return { customerId: user.id };
  if (user.role === UserRole.ADMIN) return { region: { members: { some: { userId: user.id } } } };
  if (user.role === UserRole.SUPER_ADMIN) return {};
  throw new ForbiddenException();
}
export function branchScope(user: Principal): Prisma.VendorBranchWhereInput {
  if (user.role === UserRole.SUPER_ADMIN) return {};
  if (user.role === UserRole.ADMIN) return { region: { members: { some: { userId: user.id } } } };
  if (user.role === UserRole.MERCHANT) return { members: { some: { userId: user.id } } };
  throw new ForbiddenException();
}
export async function managedBranch(db: Prisma.TransactionClient, user: Principal, id: string): Promise<void> {
  const branch = await db.vendorBranch.findFirst({ where: { AND: [{ id }, branchScope(user)] }, select: { id: true } });
  if (!branch) throw new NotFoundException();
}

export const activeBranch = { isActive: true, vendor: { isActive: true, category: { not: 'PHARMACY' as const } }, region: { isActive: true } } satisfies Prisma.VendorBranchWhereInput;
/** A product's sizes and add-ons in their shop order (docs/production/VARIANTS.md). */
export const optionGroupsSelect = { orderBy: { position: 'asc' as const }, select: { id: true, kind: true, name: true, minChoices: true, maxChoices: true, position: true,
  options: { orderBy: { position: 'asc' as const }, select: { id: true, name: true, pricePiasters: true, isAvailable: true, position: true } } } } satisfies Prisma.Product$optionGroupsArgs;
export const productSelect = { id: true, branchId: true, name: true, section: true, description: true, pricePiasters: true, wasPricePiasters: true, offerEndsAt: true, stockQuantity: true, isAvailable: true, isApproved: true, version: true, weightGrams: true, volumeCm3: true, cargoClass: true, optionGroups: optionGroupsSelect,
  images: { where: { status: { not: 'REMOVED' as const } }, select: { id: true, status: true, reviewNote: true, storedAt: true }, orderBy: { uploadedAt: 'desc' as const } } } satisfies Prisma.ProductSelect;
/** The one picture that customers see, if there is one. */
export const shownImage = { where: { status: 'APPROVED' as const }, select: { id: true, storedAt: true }, take: 1 } satisfies Prisma.Product$imagesArgs;
