import { CanActivate, ExecutionContext, ForbiddenException, Global, HttpException, Injectable, Module, ServiceUnavailableException, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { randomBytes } from 'node:crypto';
import { Prisma, User, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { hashPassword, hashToken, verifyPassword } from './password';
import { ticket } from './secrets';
import { staffMfaRequired } from '../config';
import { object, password, phone } from '../validation';

const PUBLIC = 'tayarak:public', FIRST_STEP = 'tayarak:first-step';
export const Public = () => SetMetadata(PUBLIC, true);
/** Reachable by staff who still have to turn on two-step sign-in. Everything else is refused. */
export const FirstStep = () => SetMetadata(FIRST_STEP, true);
export type Principal = Pick<User, 'id' | 'phone' | 'displayName' | 'role'>;
export interface AuthRequest {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  principal: Principal;
  sessionId: string;
}
export const principalSelect = { id: true, phone: true, displayName: true, role: true } as const;
const staff: readonly UserRole[] = ['SUPPORT', 'FINANCE', 'ADMIN', 'SUPER_ADMIN'];
export const isStaff = (role: UserRole): boolean => staff.includes(role);
/** Staff two-step sign-in: always in staging and production, by default in development, opt-in in tests. See config.ts. */
/** Shops too when SHOP_MFA_REQUIRED=true (roadmap F5f, SEC-16; owner choice). Until they enrol, a shop session opens only enrolment. */
export const mfaRequired = (role: UserRole): boolean => (isStaff(role) && staffMfaRequired()) || (role === 'MERCHANT' && process.env.SHOP_MFA_REQUIRED === 'true');

/** Counts in this process only. A deployment with several instances also needs a limit at its proxy. */
export class AttemptLimit {
  private readonly seen = new Map<string, { count: number; until: number }>();
  constructor(private readonly max: number, private readonly message: string) {}
  hit(key: string): void {
    const now = Date.now();
    for (const [old, value] of this.seen) if (value.until <= now) this.seen.delete(old);
    const entry = this.seen.get(key) ?? { count: 0, until: now + 60_000 };
    if (this.seen.size >= 10_000 && !this.seen.has(key)) throw new ServiceUnavailableException();
    this.seen.set(key, entry);
    if (++entry.count > this.max) throw new HttpException(this.message, 429);
  }
}

@Injectable()
export class IdentityService {
  private readonly dummyHash = hashPassword(randomBytes(32).toString('hex'));
  private readonly addresses = new AttemptLimit(10, 'Too many login attempts');
  private readonly phones = new AttemptLimit(10, 'Too many login attempts');
  constructor(private readonly db: PrismaService) {}

  /** Repeats a lost serialization race, such as a double tap on the sign-in button. */
  async transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try { return await this.db.$transaction(work, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 }); }
      catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !(error.code === 'P2034' || (error.code === 'P2010' && ['40001', '40P01'].includes(String(error.meta?.code))))) throw error;
        if (attempt === 4) throw new ServiceUnavailableException('Busy; try again');
        // Random pauses, so two callers that collided do not collide again at the same moment.
        await new Promise(resolve => setTimeout(resolve, (0.5 + Math.random()) * 20 * 2 ** attempt));
      }
    }
  }

  async login(body: unknown, ip: string) {
    this.addresses.hit(ip);
    const input = object(body, ['phone', 'password']);
    const number = phone(input.phone);
    this.phones.hit(number);
    const secret = password(input.password);
    const user = await this.db.user.findUnique({ where: { phone: number } });
    const valid = await verifyPassword(secret, user?.passwordHash ?? await this.dummyHash);
    if (!user || !valid || !user.isActive) throw new UnauthorizedException('Invalid credentials');
    return this.transaction(async tx => {
      // Recheck after the expensive password verification so a concurrent disable/reset wins.
      const current = await tx.user.findFirst({ where: { id: user.id, isActive: true, passwordHash: user.passwordHash }, select: { id: true, role: true, phone: true, mfa: { select: { enabledAt: true } } } });
      if (!current) throw new UnauthorizedException('Invalid credentials');
      if (!current.mfa?.enabledAt) return this.openSession(tx, current, false);
      // The password alone opens nothing: this ticket is only good for the second step.
      const value = ticket(), expiresAt = new Date(Date.now() + 5 * 60_000);
      await tx.identityChallenge.create({ data: { purpose: 'MFA_LOGIN', userId: current.id, phone: current.phone, ticketHash: hashToken(value), expiresAt } });
      return { mfaRequired: true, ticket: value, expiresAt };
    });
  }
  async openSession(tx: Prisma.TransactionClient, user: Pick<User, 'id' | 'role'>, mfa: boolean, action = 'AUTH_LOGIN') {
    const token = ticket(), now = new Date(), expiresAt = new Date(now.getTime() + 8 * 60 * 60 * 1000);
    await tx.authSession.deleteMany({ where: { userId: user.id, expiresAt: { lte: now } } });
    await tx.authSession.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt, mfaAt: mfa ? now : null } });
    await tx.auditLog.create({ data: { actorId: user.id, action, entityKind: 'User', entityId: user.id } });
    return { accessToken: token, tokenType: 'Bearer', expiresAt, ...(mfaRequired(user.role) && !mfa ? { mfaEnrollmentRequired: true } : {}) };
  }

  async authenticate(header: string | string[] | undefined) {
    if (typeof header !== 'string' || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw new UnauthorizedException();
    const session = await this.db.authSession.findUnique({ where: { tokenHash: hashToken(header.slice(7)) }, include: { user: { select: { ...principalSelect, isActive: true } } } });
    if (!session || session.expiresAt <= new Date() || !session.user.isActive) throw new UnauthorizedException();
    const { isActive: _, ...principal } = session.user;
    return { principal, sessionId: session.id, firstStepOnly: mfaRequired(principal.role) && !session.mfaAt };
  }

  async logout(request: AuthRequest): Promise<void> {
    await this.db.$transaction(async tx => {
      await tx.authSession.deleteMany({ where: { id: request.sessionId, userId: request.principal.id } });
      await tx.auditLog.create({ data: { actorId: request.principal.id, action: 'AUTH_LOGOUT', entityKind: 'User', entityId: request.principal.id } });
    });
  }
}

@Injectable()
class SessionGuard implements CanActivate {
  constructor(private readonly identity: IdentityService, private readonly reflector: Reflector) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const marked = (key: string) => this.reflector.getAllAndOverride<boolean>(key, [context.getHandler(), context.getClass()]);
    if (marked(PUBLIC)) return true;
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const { firstStepOnly, ...session } = await this.identity.authenticate(req.headers.authorization);
    if (firstStepOnly && !marked(FIRST_STEP)) throw new ForbiddenException('Turn on two-step sign-in first');
    Object.assign(req, session);
    return true;
  }
}

@Global()
@Module({ providers: [IdentityService, { provide: APP_GUARD, useClass: SessionGuard }], exports: [IdentityService] })
export class IdentityModule {}

export const isAdmin = (user: Principal): boolean => user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN;
