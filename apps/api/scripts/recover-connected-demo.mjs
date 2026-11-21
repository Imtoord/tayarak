import '../dist/env.js';
import { PrismaClient } from '@prisma/client';
import { readFile, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Recovery for an abruptly terminated LOCAL demo only, never a database reset.
const file = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.local/connected-demo.json');
const meta = JSON.parse(await readFile(file, 'utf8'));
const origin = new URL(meta.apiOrigin), target = new URL(process.env.TEST_DATABASE_URL ?? 'file:///');
if (process.env.ALLOW_SYNTHETIC_DEMO !== 'true' || meta.mode !== 'SYNTHETIC_TEST_DATABASE_ONLY' || !/^[a-f0-9-]{36}$/.test(meta.runId) || origin.hostname !== '127.0.0.1' || origin.protocol !== 'http:' || origin.origin !== meta.apiOrigin || !['localhost', '127.0.0.1'].includes(target.hostname) || !target.pathname.endsWith('_test') || target.pathname === new URL(process.env.DATABASE_URL ?? 'file:///').pathname) throw new Error('Isolated local synthetic cleanup guard rejected');
let running = false;
try { await fetch(`${origin.origin}/api/health`, { signal: AbortSignal.timeout(1500) }); running = true; } catch { /* no listener */ }
if (running) throw new Error('Stop the matching synthetic server before recovery');
process.env.DATABASE_URL = target.href;
const db = new PrismaClient();
try {
  const region = await db.region.findUnique({ where: { slug: `synthetic-${meta.runId}` } });
  if (region) {
    if (region.name !== 'منطقة تجريبية • ليست نطاق خدمة') throw new Error('Synthetic ownership mismatch');
    const riders = await db.rider.findMany({ where: { regionId: region.id } });
    const orders = await db.order.findMany({ where: { regionId: region.id }, select: { customerId: true, isSandbox: true } });
    if (orders.some(order => !order.isSandbox)) throw new Error('Non-sandbox records prevent cleanup');
    const regionMembers = await db.regionMembership.findMany({ where: { regionId: region.id } });
    const branches = await db.vendorBranch.findMany({ where: { regionId: region.id } });
    const branchMembers = await db.branchMembership.findMany({ where: { branchId: { in: branches.map(b => b.id) } } });
    const ids = [...new Set([...orders.map(o => o.customerId), ...riders.map(r => r.userId), ...regionMembers.map(m => m.userId), ...branchMembers.map(m => m.userId)])];
    const accounts = await db.user.findMany({ where: { id: { in: ids } }, include: { regions: true, branches: { include: { branch: true } }, orders: { select: { regionId: true } } } });
    if (accounts.length !== ids.length || accounts.some(u => !u.displayName.endsWith('• تجريبي') || !/^\+1999\d{10}$/.test(u.phone) || u.regions.some(r => r.regionId !== region.id) || u.branches.some(b => b.branch.regionId !== region.id) || u.orders.some(o => o.regionId !== region.id))) throw new Error('Cross-run or non-synthetic accounts prevent cleanup');
    const vendorIds = [...new Set(branches.map(b => b.vendorId))], riderIds = riders.map(r => r.id);
    if (await db.vendorBranch.count({ where: { vendorId: { in: vendorIds }, regionId: { not: region.id } } })) throw new Error('Shared vendors prevent cleanup');
    const finances = await Promise.all([db.merchantPayment.count({ where: { riderId: { in: riderIds } } }), db.deliveryTrip.count({ where: { order: { regionId: region.id } } }), db.riderSettlement.count({ where: { riderId: { in: riderIds } } }), db.riderLedgerEntry.count({ where: { riderId: { in: riderIds } } })]);
    if (finances.some(Boolean)) throw new Error('Financial history needs operator review; never erase it');
    await db.$transaction(async tx => {
      await tx.dispatchEvent.deleteMany({ where: { job: { regionId: region.id } } });
      await tx.dispatchOffer.deleteMany({ where: { job: { regionId: region.id } } });
      await tx.dispatchJob.deleteMany({ where: { regionId: region.id } });
      await tx.dispatchAssignment.deleteMany({ where: { order: { regionId: region.id } } });
      await tx.dispatchRoute.deleteMany({ where: { riderId: { in: riderIds } } });
      await tx.cancellationRequest.deleteMany({ where: { order: { regionId: region.id } } });
      await tx.orderItem.deleteMany({ where: { vendorOrder: { order: { regionId: region.id } } } });
      await tx.vendorOrder.deleteMany({ where: { order: { regionId: region.id } } });
      await tx.order.deleteMany({ where: { regionId: region.id } });
      await tx.deliveryQuote.deleteMany({ where: { regionId: region.id } });
      await tx.cart.deleteMany({ where: { customerId: { in: ids } } });
      await tx.product.deleteMany({ where: { branchId: { in: branches.map(b => b.id) } } });
      await tx.branchMembership.deleteMany({ where: { userId: { in: ids } } });
      await tx.regionMembership.deleteMany({ where: { userId: { in: ids } } });
      await tx.vendorBranch.deleteMany({ where: { regionId: region.id } });
      await tx.vendor.deleteMany({ where: { id: { in: vendorIds } } });
      await tx.rider.deleteMany({ where: { id: { in: riderIds } } });
      await tx.pricingRule.deleteMany({ where: { regionId: region.id } });
      await tx.vehiclePolicy.deleteMany({ where: { regionId: region.id } });
      await tx.authSession.deleteMany({ where: { userId: { in: ids } } });
      await tx.auditLog.deleteMany({ where: { actorId: { in: ids } } });
      await tx.mutationReceipt.deleteMany({ where: { actorId: { in: ids } } });
      await tx.user.deleteMany({ where: { id: { in: ids } } });
      await tx.region.delete({ where: { id: region.id } });
    }, { timeout: 30000 });
  }
  if (JSON.parse(await readFile(file, 'utf8')).runId === meta.runId) await unlink(file);
  console.log('Recovered only the matching synthetic demo fixtures; no reset or unrelated-data deletion.');
} finally { await db.$disconnect(); }
