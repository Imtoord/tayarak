import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, HttpCode, Injectable, Module, NotFoundException, Param, Patch, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { Mutations } from '../management/mutations';
import { boolean, integer, object, phone, searchedPhone, text } from '../validation';
import { AccountModule, AccountService } from './accounts';
import { appRoles, AuthRequest, endSessions, IdentityService, isAdmin, Principal, secondStepAsked, sessionStillOpen } from './identity';
import { hashPassword } from './password';
import { emailAddress } from './mailbox';
import { requestOrigin } from '../request-context';

type Db = Prisma.TransactionClient;
const pageSize = 50;
/** Finance is created above the region so that a regional admin cannot supply their own second approver. */
const managedBy: Partial<Record<UserRole, readonly UserRole[]>> = { ADMIN: ['MERCHANT', 'RIDER', 'SUPPORT'], SUPER_ADMIN: ['MERCHANT', 'RIDER', 'SUPPORT', 'FINANCE', 'ADMIN', 'CUSTOMER'] };
const select = { id: true, phone: true, displayName: true, role: true, isActive: true, version: true, createdAt: true, passwordSetAt: true, googleSub: true, email: true, mfa: { select: { enabledAt: true } }, rider: { select: { status: true } },
  regions: { select: { region: { select: { id: true, name: true } } } }, branches: { select: { branch: { select: { id: true, label: true, regionId: true, vendor: { select: { name: true } } } } } },
  clinicMemberships: { select: { clinic: { select: { id: true, name: true, regionId: true } } } } } satisfies Prisma.UserSelect;
type Row = Prisma.UserGetPayload<{ select: typeof select }>;
/** Every region that an account reaches: its own, those of its shop branches, and those of the clinics it works at. */
const reach = (row: Row) => [...row.regions.map(r => r.region.id), ...row.branches.map(b => b.branch.regionId), ...row.clinicMemberships.map(m => m.clinic.regionId)];
/** A customer with an email recovers alone. One that staff made has no email, and without this no way back in. */
const codeByStaff = (row: { role: UserRole; email: string | null }) => row.role !== 'CUSTOMER' || (process.env.CUSTOMER_STAFF_ONBOARDING === 'true' && !row.email);
const ids = (value: unknown, name: string): string[] => {
  if (!Array.isArray(value) || !value.length || value.length > 50) throw new BadRequestException(`Invalid ${name}`);
  const list = value.map(item => text(item, name, 64));
  if (new Set(list).size !== list.length) throw new BadRequestException(`Invalid ${name}`);
  return list;
};

@Injectable()
export class AccountAdministration {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations, private readonly identity: IdentityService, private readonly accounts: AccountService) {}
  private admin(user: Principal) { if (!isAdmin(user)) throw new ForbiddenException(); }
  private async ownRegions(db: Db, user: Principal): Promise<Set<string> | null> { return user.role === 'SUPER_ADMIN' ? null : new Set((await db.regionMembership.findMany({ where: { userId: user.id }, select: { regionId: true } })).map(row => row.regionId)); }
  /** A regional admin needs every region the account reaches, not only one of them. */
  private manages(user: Principal, own: Set<string> | null, row: Row) {
    return row.id !== user.id && !!managedBy[user.role]?.includes(row.role) && (!own || (reach(row).length > 0 && reach(row).every(id => own.has(id))));
  }
  private view(user: Principal, own: Set<string> | null, row: Row) {
    const { mfa, rider, regions, branches, clinicMemberships, passwordSetAt, googleSub, email, phone: number, ...rest } = row;
    // Customer phones are for finding an account, not for a contact list.
    return { ...rest, phone: row.role === 'CUSTOMER' ? `${number.slice(0, 3)}•••${number.slice(-3)}` : number, activated: !!passwordSetAt || !!googleSub, mfaEnabled: !!mfa?.enabledAt, mfaOffered: !appRoles.includes(row.role) && secondStepAsked(row.role), riderStatus: rider?.status ?? null, regions: regions.map(r => r.region),
      branches: branches.map(({ branch }) => ({ id: branch.id, label: branch.label, vendorName: branch.vendor.name })), clinics: clinicMemberships.map(({ clinic }) => ({ id: clinic.id, name: clinic.name })), canManage: this.manages(user, own, row), canGetSetupCode: codeByStaff({ role: row.role, email }),
      // Staff see the email of the accounts they keep (a customer's stays private): password and phone codes go there.
      ...(row.role === 'CUSTOMER' ? {} : { email }) };
  }
  async list(user: Principal, query: unknown) {
    this.admin(user);
    const input = object(query, ['regionId', 'role', 'search', 'after']), regionId = input.regionId === undefined ? undefined : text(input.regionId, 'regionId', 64), after = input.after === undefined ? undefined : text(input.after, 'after', 64);
    const role = input.role === undefined ? undefined : input.role as UserRole, search = input.search === undefined ? undefined : text(input.search, 'search', 80);
    if (role !== undefined && !Object.values(UserRole).includes(role)) throw new BadRequestException('Invalid role');
    const own = await this.ownRegions(this.db, user);
    if (!regionId && own) throw new BadRequestException('Choose a region');
    if (regionId && own && !own.has(regionId)) throw new NotFoundException();
    const inRegion: Prisma.UserWhereInput = regionId ? { OR: [{ regions: { some: { regionId } } }, { branches: { some: { branch: { regionId } } } }, { clinicMemberships: { some: { clinic: { regionId } } } }, { role: 'CUSTOMER', orders: { some: { regionId } } }] } : {};
    const number = search ? searchedPhone(search, 8) : null;
    const found: Prisma.UserWhereInput = !search ? {} : number ? { phone: number } : { displayName: { contains: search, mode: 'insensitive' } };
    const rows = await this.db.user.findMany({ where: { AND: [inRegion, found, role ? { role } : {}, after ? { id: { gt: after } } : {}] }, select, orderBy: { id: 'asc' }, take: pageSize + 1 });
    return { items: rows.slice(0, pageSize).map(row => this.view(user, own, row)), nextAfter: rows.length > pageSize ? rows[pageSize - 1].id : null, creatableRoles: managedBy[user.role]!.filter(value => value !== 'CUSTOMER') };
  }
  private async target(db: Db, user: Principal, id: string) {
    const own = await this.ownRegions(db, user), row = await db.user.findUnique({ where: { id }, select });
    if (!row || (own && !reach(row).some(region => own.has(region)))) throw new NotFoundException();
    if (!this.manages(user, own, row)) throw new ForbiddenException('This account is managed at a higher level');
    return { own, row };
  }
  /** Shops get branches, everybody else gets regions. A Rider works in one region. */
  private async grants(db: Db, own: Set<string> | null, role: UserRole, input: Record<string, unknown>) {
    if (role === 'MERCHANT') {
      if (input.regionIds !== undefined) throw new BadRequestException('A shop account gets branches');
      const branchIds = ids(input.branchIds, 'branchIds'), found = await db.vendorBranch.findMany({ where: { id: { in: branchIds } }, select: { regionId: true } });
      if (found.length !== branchIds.length || found.some(branch => own && !own.has(branch.regionId))) throw new NotFoundException();
      return { regionIds: [], branchIds };
    }
    if (input.branchIds !== undefined) throw new BadRequestException('Only a shop account gets branches');
    const regionIds = ids(input.regionIds, 'regionIds');
    if (role === 'RIDER' && regionIds.length !== 1) throw new BadRequestException('A Rider works in one region');
    if (await db.region.count({ where: { id: { in: regionIds } } }) !== regionIds.length || regionIds.some(region => own && !own.has(region))) throw new NotFoundException();
    return { regionIds, branchIds: [] };
  }
  private audit(tx: Db, user: Principal, action: string, id: string, detail: Prisma.InputJsonObject) { return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'User', entityId: id, detailJson: detail } }); }

  async create(user: Principal, key: unknown, body: unknown) {
    this.admin(user);
    const input = object(body, ['phone', 'displayName', 'role', 'regionIds', 'branchIds', 'reason', 'email']), number = phone(input.phone), email = optionalEmail(input.email), displayName = text(input.displayName, 'displayName', 80), reason = text(input.reason, 'reason', 500), role = input.role as UserRole;
    if (!managedBy[user.role]!.includes(role) || role === 'CUSTOMER') throw new ForbiddenException('This role is created at a higher level');
    // Nobody knows this password. The person chooses their own with the setup code.
    const passwordHash = await hashPassword(randomBytes(48).toString('hex'));
    return taken(this.mutations.run(user, key, 'account:create', body, async tx => {
      const own = await this.ownRegions(tx, user), { regionIds, branchIds } = await this.grants(tx, own, role, input);
      if (email) await emailFree(tx, email);
      const row = await tx.user.create({ data: { phone: number, displayName, role, passwordHash, ...(email ? { email } : {}), regions: { create: regionIds.map(regionId => ({ regionId })) }, branches: { create: branchIds.map(branchId => ({ branchId })) } }, select });
      await this.audit(tx, user, 'ACCOUNT_CREATED', row.id, { role, reason });
      return this.view(user, own, row);
    }));
  }
  async update(user: Principal, rawId: string, key: unknown, body: unknown) {
    this.admin(user);
    const id = text(rawId, 'userId', 64), input = object(body, ['expectedVersion', 'displayName', 'isActive', 'regionIds', 'branchIds', 'reason', 'email']), version = integer(input.expectedVersion, 'expectedVersion'), reason = text(input.reason, 'reason', 500);
    const displayName = input.displayName === undefined ? undefined : text(input.displayName, 'displayName', 80), isActive = input.isActive === undefined ? undefined : boolean(input.isActive, 'isActive'), moving = input.regionIds !== undefined || input.branchIds !== undefined;
    // email: a string sets the address codes go to, null removes it. A customer's own email is theirs to change.
    const email = input.email === undefined ? undefined : input.email === null ? null : emailAddress(input.email);
    if (displayName === undefined && isActive === undefined && !moving && email === undefined) throw new BadRequestException('No changes');
    await this.target(this.db, user, id);
    return taken(this.mutations.run(user, key, `account:${id}:update`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${id} FOR UPDATE`;
      const { own, row } = await this.target(tx, user, id);
      if (row.version !== version) throw new ConflictException('Account changed; refresh');
      if (moving) {
        if (row.role === 'CUSTOMER') throw new BadRequestException('A customer has no regions');
        const { regionIds, branchIds } = await this.grants(tx, own, row.role, input);
        // The Rider profile owns vehicle, limits and statements, so the region moves there first.
        if (row.rider && regionIds[0] !== row.regions[0]?.region.id) throw new ConflictException('Change the region in the Rider profile');
        await tx.regionMembership.deleteMany({ where: { userId: id } }); await tx.branchMembership.deleteMany({ where: { userId: id } });
        await tx.regionMembership.createMany({ data: regionIds.map(regionId => ({ userId: id, regionId })) }); await tx.branchMembership.createMany({ data: branchIds.map(branchId => ({ userId: id, branchId })) });
      }
      if (email !== undefined && row.role === 'CUSTOMER') throw new ForbiddenException('A customer changes their own email');
      if (email) await emailFree(tx, email, id);
      const saved = await tx.user.update({ where: { id }, data: { version: { increment: 1 }, ...(displayName === undefined ? {} : { displayName }), ...(isActive === undefined ? {} : { isActive }), ...(email === undefined || email === row.email ? {} : { email, googleSub: null }) }, select });
      // A Google account came in through the old address, so it goes with it, and so do the sessions it opened. A Rider
      // without a password then sets one by «نسيت كلمة المرور» at the new address, or with a setup code.
      if (row.googleSub && !saved.googleSub) { await tx.authSession.deleteMany({ where: { userId: id } }); await tx.deviceToken.deleteMany({ where: { userId: id } }); }
      if (isActive === false) {
        await endSessions(tx, id);
        await tx.identityChallenge.updateMany({ where: { userId: id, consumedAt: null }, data: { consumedAt: new Date() } });
        await tx.rider.updateMany({ where: { userId: id }, data: { online: false, operationVersion: { increment: 1 } } });
      }
      await this.audit(tx, user, isActive === false ? 'ACCOUNT_DISABLED' : isActive === true && !row.isActive ? 'ACCOUNT_ENABLED' : 'ACCOUNT_UPDATED', id, { reason, grantsChanged: moving, ...(email !== undefined ? { emailChanged: true } : {}) });
      return this.view(user, await this.ownRegions(tx, user), saved);
    }));
  }
  /** Not stored as a receipt: the answer contains the code. Asking again replaces the earlier one. */
  private async sensitive<T>(user: Principal, rawId: string, body: unknown, work: (tx: Db, row: Row, reason: string) => Promise<T>): Promise<T> {
    this.admin(user);
    const id = text(rawId, 'userId', 64), reason = text(object(body, ['reason']).reason, 'reason', 500);
    return this.identity.transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${id} FOR UPDATE`;
      const { row } = await this.target(tx, user, id);
      if (!await tx.user.findFirst({ where: { id: user.id, role: user.role, isActive: true }, select: { id: true } })) throw new ForbiddenException();
      return work(tx, row, reason);
    });
  }
  /**
   * Pilot onboarding without SMS (roadmap F5b, owner decision D5). Only with CUSTOMER_STAFF_ONBOARDING=true: an
   * administrator who has checked the person's phone number (in person or by calling it) creates a customer account,
   * and the answer carries the one setup code the customer activates with. The code is not stored as a receipt, and
   * nobody but the customer ever knows the password.
   */
  async createCustomer(user: Principal, body: unknown) {
    this.admin(user);
    if (process.env.CUSTOMER_STAFF_ONBOARDING !== 'true') throw new ServiceUnavailableException('Staff-created customer accounts are off');
    const input = object(body, ['phone', 'displayName', 'reason']), number = phone(input.phone), displayName = text(input.displayName, 'displayName', 80), reason = text(input.reason, 'reason', 500);
    const passwordHash = await hashPassword(randomBytes(48).toString('hex'));
    return this.identity.transaction(async tx => {
      if (!await tx.user.findFirst({ where: { id: user.id, role: user.role, isActive: true }, select: { id: true } })) throw new ForbiddenException();
      // Only another customer account takes the number: a Rider or shop owner may also order with it.
      if (await tx.user.findFirst({ where: { phone: number, role: 'CUSTOMER' }, select: { id: true } })) throw new ConflictException('This phone already has an account');
      const row = await tx.user.create({ data: { phone: number, displayName, role: 'CUSTOMER', passwordHash }, select: { id: true, phone: true } });
      await this.audit(tx, user, 'CUSTOMER_CREATED_BY_STAFF', row.id, { reason });
      return { id: row.id, ...await this.accounts.issueSetupCode(tx, row) };
    });
  }
  setupCode(user: Principal, id: string, body: unknown) {
    return this.sensitive(user, id, body, async (tx, row, reason) => {
      if (!codeByStaff(row)) throw new ForbiddenException('This customer recovers with their own email or phone');
      if (!row.isActive) throw new ConflictException('Enable the account first');
      await this.audit(tx, user, 'ACCOUNT_SETUP_CODE_ISSUED', row.id, { reason });
      return this.accounts.issueSetupCode(tx, row);
    });
  }
  resetMfa(user: Principal, id: string, body: unknown) {
    return this.sensitive(user, id, body, async (tx, row, reason) => {
      if (!row.mfa) throw new ConflictException('Two-step sign-in is not on');
      await tx.userMfa.delete({ where: { userId: row.id } }); await endSessions(tx, row.id);
      await this.audit(tx, user, 'ACCOUNT_MFA_RESET', row.id, { reason });
      return { id: row.id, mfaEnabled: false };
    });
  }
  /** The account's open sessions: when each started and was last used, and whether it is a phone app. Never a token. */
  async sessions(user: Principal, rawId: string) {
    this.admin(user);
    const id = text(rawId, 'userId', 64);
    await this.target(this.db, user, id);
    const rows = await this.db.authSession.findMany({ where: { userId: id, ...sessionStillOpen(new Date()) }, orderBy: { lastSeenAt: 'desc' }, take: 50, select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, refreshExpiresAt: true, mfaAt: true, refreshHash: true } });
    return rows.map(({ refreshHash, refreshExpiresAt, ...r }) => ({ ...r, expiresAt: refreshExpiresAt ?? r.expiresAt, app: refreshHash !== null }));
  }
  /** For a clinic (clinics/clinic-admin.ts): an account that is there already may work at it only if this person manages it. */
  async mayJoinClinic(tx: Db, user: Principal, number: string) {
    const row = await tx.user.findFirst({ where: { phone: number, role: { not: 'CUSTOMER' } }, select });
    if (!row) return null;
    if (row.role !== 'MERCHANT' || !row.isActive || !this.manages(user, await this.ownRegions(tx, user), row)) throw new ConflictException('This phone already has an account that cannot be used here');
    return { id: row.id, displayName: row.displayName };
  }
  /** Ends every session of the account at once (a lost phone, a suspected takeover), and what those phones receive. Audited with the reason. */
  revokeSessions(user: Principal, id: string, body: unknown) {
    return this.sensitive(user, id, body, async (tx, row, reason) => {
      if (row.id === user.id) throw new ForbiddenException('Use "sign out other devices" on your own account');
      const count = await endSessions(tx, row.id);
      await this.audit(tx, user, 'ACCOUNT_SESSIONS_REVOKED', row.id, { reason, sessions: count });
      return { id: row.id, ended: count };
    });
  }
}

@Controller('api/admin/users')
class AccountAdministrationController {
  constructor(private readonly service: AccountAdministration) {}
  @Get() @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Query() q: unknown) { return this.service.list(r.principal, q); }
  @Post() @Header('Cache-Control', 'no-store') create(@Req() r: AuthRequest, @Body() b: unknown) { return this.service.create(r.principal, r.headers['idempotency-key'], b); }
  @Patch(':id') @Header('Cache-Control', 'no-store') update(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.update(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('customers') @HttpCode(200) @Header('Cache-Control', 'no-store') createCustomer(@Req() r: AuthRequest, @Body() b: unknown) { return this.service.createCustomer(r.principal, b); }
  @Post(':id/setup-code') @HttpCode(200) @Header('Cache-Control', 'no-store') setupCode(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.setupCode(r.principal, id, b); }
  @Get(':id/sessions') @Header('Cache-Control', 'no-store') sessions(@Req() r: AuthRequest, @Param('id') id: string) { return this.service.sessions(r.principal, id); }
  @Post(':id/sessions/revoke') @HttpCode(200) @Header('Cache-Control', 'no-store') revokeSessions(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.revokeSessions(r.principal, id, b); }
  @Post(':id/mfa-reset') @HttpCode(200) resetMfa(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.service.resetMfa(r.principal, id, b); }
}
@Module({ imports: [AccountModule], controllers: [AccountAdministrationController], providers: [AccountAdministration, Mutations], exports: [AccountAdministration] })
export class AccountAdministrationModule {}

/** An optional email for an account staff make; empty means none. */
function optionalEmail(value: unknown): string | null {
  return value === undefined || value === null || value === '' ? null : emailAddress(value);
}

/** A phone or an email already on another account: a clear 409, never a database error. */
async function taken<T>(work: Promise<T>): Promise<T> {
  try { return await work; } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException(String(error.meta?.target ?? '').includes('email') ? 'This email is already on another account' : 'This phone already has an account');
    throw error;
  }
}

/** One email per non-customer account (a customer account may share it: one person can be both, D10 email rules). */
export async function emailFree(tx: Db, email: string, except?: string) {
  if (await tx.user.findFirst({ where: { email, role: { not: 'CUSTOMER' }, ...(except ? { id: { not: except } } : {}) }, select: { id: true } })) throw new ConflictException('This email is already on another account');
}
