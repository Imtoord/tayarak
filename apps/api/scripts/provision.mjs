// Trusted operator CLI. No public account creation, passwords, grants or test accounts seeded by default.
import '../dist/env.js';
import { PrismaClient, UserRole } from '@prisma/client';
import { hashPassword } from '../dist/identity/password.js';
import { phone, text } from '../dist/validation.js';
const args = process.argv.slice(2);
const usage = 'provision.mjs <E.164-phone> <display-name> <role> [region-id|-] [branch-id|-]; password via TAYARAK_BOOTSTRAP_PASSWORD';
if (args.length < 3 || args.length > 5) throw new Error(usage);
const [number, name, role, regionId, branchId] = args;
if (!Object.values(UserRole).includes(role)) throw new Error('Invalid role');
if (role === 'MERCHANT' && (!branchId || branchId === '-')) throw new Error('Merchant requires a branch grant');
if (['ADMIN', 'SUPPORT', 'FINANCE', 'RIDER'].includes(role) && (!regionId || regionId === '-')) throw new Error('Role requires a region grant');
if (branchId && branchId !== '-' && role !== 'MERCHANT') throw new Error('Only MERCHANT may receive branch grants');
const passwordHash = await hashPassword(process.env.TAYARAK_BOOTSTRAP_PASSWORD ?? '');
delete process.env.TAYARAK_BOOTSTRAP_PASSWORD;
const db = new PrismaClient();
try {
  await db.$transaction(async tx => {
    const user = await tx.user.create({ data: {
      phone: phone(number), displayName: text(name, 'displayName'), role, passwordHash, passwordSetAt: new Date(),
      ...(regionId && regionId !== '-' ? { regions: { create: { regionId } } } : {}),
      ...(branchId && branchId !== '-' ? { branches: { create: { branchId } } } : {}),
    } });
    await tx.auditLog.create({ data: { actorId: user.id, action: 'OPERATOR_USER_PROVISIONED', entityKind: 'User', entityId: user.id, detailJson: { source: 'trusted-local-operator', role } } });
  });
  console.log('Account created. No password or session token is logged.');
} catch {
  console.error('Provisioning failed. Check unique phone and valid region/branch IDs.');
  process.exitCode = 1;
} finally { await db.$disconnect(); }
