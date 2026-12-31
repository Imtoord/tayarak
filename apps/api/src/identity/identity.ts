import { BadRequestException, CanActivate, ExecutionContext, ForbiddenException, Global, HttpException, Injectable, Module, ServiceUnavailableException, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma, User, UserRole } from '@prisma/client';
import { busy, writeConflict } from '../database/conflicts';
import { PrismaService } from '../database/prisma.service';
import { hashPassword, hashToken, verifyPassword } from './password';
import { accountsAt, emailAddress, mailboxKey } from './mailbox';
import { ticket } from './secrets';
import { staffMfaRequired } from '../config';
import { boolean, object, password, phone } from '../validation';
import { requestOrigin } from '../request-context';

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
/**
 * One phone number, like one email, may hold one customer account and one other account (owner, 18 December 2026): a
 * Rider may also order as a customer with the same number. The apps say which side they mean; `RIDER` stands for the
 * side of every role but the customer's. Each side stays unique on its own (migration 20261218100000_phone_per_side).
 */
export type Side = 'CUSTOMER' | 'RIDER';
export function sideOf(value: unknown): Side | null {
  if (value === undefined || value === null) return null;
  if (value !== 'RIDER' && value !== 'CUSTOMER') throw new BadRequestException('Invalid role');
  return value;
}
export const onSide = (side: Side) => side === 'CUSTOMER' ? { role: UserRole.CUSTOMER } : { role: { not: UserRole.CUSTOMER } };
const inSide = (row: { role: UserRole }, side: Side) => (row.role === 'CUSTOMER') === (side === 'CUSTOMER');
/** Without a side, the account that is not a customer's comes first: the portal never serves customers. */
export const workerFirst = <T extends { role: UserRole }>(rows: T[]): T[] => [...rows].sort((a, b) => Number(a.role === 'CUSTOMER') - Number(b.role === 'CUSTOMER'));
/** Staff two-step sign-in: only with IDENTITY_STAFF_MFA_REQUIRED=true. See config.ts. */
/** Shops too when SHOP_MFA_REQUIRED=true (roadmap F5f, SEC-16; owner choice). Until they enrol, a shop session opens only enrolment. */
export const mfaRequired = (role: UserRole): boolean => (isStaff(role) && staffMfaRequired()) || (role === 'MERCHANT' && process.env.SHOP_MFA_REQUIRED === 'true');
/**
 * Whether an account that has a second step is asked for it. Staff are not while the switch is off, also those who
 * enrolled before: their enrolment is kept, so turning the switch on asks them again. A shop chooses for itself.
 */
export const secondStepAsked = (role: UserRole): boolean => !isStaff(role) || staffMfaRequired();
/** Session rules (roadmap F5d): every session lasts at most 8 hours; staff are signed out after 30 minutes without a
 *  request; one account keeps its 5 newest sessions. */
export const sessionHours = 8, staffIdleMinutes = 30, sessionsPerUser = 5;
/** The phone apps may ask to stay signed in: a 15-minute access token and a refresh token that lasts 30 days from its
 *  last use and changes every time it is used. Staff and shops sign in through the portal and never get one. */
export const appRoles: readonly UserRole[] = ['CUSTOMER', 'RIDER'];
export const accessMinutes = 15, refreshDays = 30;
/** A session is over when its access token has expired and it has no refresh token still valid. */
export const endedSession = (now: Date): Prisma.AuthSessionWhereInput => ({ expiresAt: { lte: now }, OR: [{ refreshExpiresAt: null }, { refreshExpiresAt: { lte: now } }] });
/** The opposite, for the lists of an account's open sessions: a phone left alone for a quarter of an hour is still signed in. */
export const sessionStillOpen = (now: Date): Prisma.AuthSessionWhereInput => ({ OR: [{ expiresAt: { gt: now } }, { refreshExpiresAt: { gt: now } }] });
/** `keepSignedIn` of a sign-in or a sign-up; an app that does not send it gets the short session. */
export const staysSignedIn = (value: unknown): boolean => value !== undefined && boolean(value, 'keepSignedIn');
/**
 * Ends the account's sessions, all of them or all but `keep`, and the notifications those phones and browsers get with
 * them: a lost phone must not go on showing this account's orders. A device whose session is not known counts as
 * another one; the apps register again at each start. Signing out on the device itself takes only that device (logout),
 * and a session that nobody ended on purpose (it ran out, or gave way to a newer sign-in) takes none. Returns how many
 * sessions ended.
 */
export async function endSessions(tx: Prisma.TransactionClient, userId: string, keep?: string): Promise<number> {
  await tx.deviceToken.deleteMany({ where: { userId, ...(keep ? { OR: [{ sessionId: null }, { sessionId: { not: keep } }] } : {}) } });
  return (await tx.authSession.deleteMany({ where: { userId, ...(keep ? { id: { not: keep } } : {}) } })).count;
}

/**
 * A per-key request limit shared by every API instance: the counters live in PostgreSQL ("AttemptCounter"), so a
 * second instance, or a restart, does not reset them. Each key gets `max` requests per window (a minute unless given)
 * from its first request, by the database clock. Keys (IP addresses, phone numbers, user IDs) are stored only as SHA-256 hashes, and expired
 * rows are purged as the limit is used. A count is committed on its own, outside the caller's transaction, so a
 * refused or failed attempt still counts.
 */
export class AttemptLimit {
  private static calls = 0;
  constructor(private readonly scope: string, private readonly max: number, private readonly message: string, private readonly status = 429, private readonly windowSeconds = 60) {}
  private keyHash(key: string) { return createHash('sha256').update(`${this.scope}\u0000${key}`).digest('hex'); }
  async hit(db: PrismaService, key: string): Promise<void> {
    const keyHash = this.keyHash(key);
    const [row] = await db.$queryRaw<{ count: number }[]>`
      INSERT INTO "AttemptCounter" ("scope", "keyHash", "count", "until")
      VALUES (${this.scope}, ${keyHash}, 1, clock_timestamp() + ${this.windowSeconds} * interval '1 second')
      ON CONFLICT ("scope", "keyHash") DO UPDATE SET
        "count" = CASE WHEN "AttemptCounter"."until" <= clock_timestamp() THEN 1 ELSE least("AttemptCounter"."count", 1000000) + 1 END,
        "until" = CASE WHEN "AttemptCounter"."until" <= clock_timestamp() THEN clock_timestamp() + ${this.windowSeconds} * interval '1 second' ELSE "AttemptCounter"."until" END
      RETURNING "count"`;
    if (++AttemptLimit.calls % 200 === 0) await db.$executeRaw`DELETE FROM "AttemptCounter" WHERE "until" < clock_timestamp() - interval '1 minute'`;
    if (row.count > this.max) throw this.status === 503 ? new ServiceUnavailableException(this.message) : new HttpException(this.message, this.status);
  }
  /** Starts the key's count again, for example once the person proved they own the phone. */
  async forget(db: Prisma.TransactionClient | PrismaService, key: string): Promise<void> {
    await db.$executeRaw`DELETE FROM "AttemptCounter" WHERE "scope" = ${this.scope} AND "keyHash" = ${this.keyHash(key)}`;
  }
}

/**
 * Password guesses against one phone number or one mailbox (every spelling of it, `mailboxKey`), whichever public screen
 * they come from (signing in, deleting the account on the web page): 10 a minute and 50 a day, on top of the limits per
 * address. Customer passwords may be as short as
 * 8 characters (D10), so a slow guesser spread over many addresses must also stop. Every try counts, right or wrong;
 * a person who reaches the daily limit can still recover the account with a phone code, which starts the count again.
 */
export const phoneGuesses = new AttemptLimit('login:phone', 10, 'Too many login attempts');
export const phoneGuessesDaily = new AttemptLimit('login:phone-day', 50, 'Too many login attempts for this number today; try again tomorrow or reset the password', 429, 86_400);
export async function guessOnPhone(db: PrismaService, phone: string): Promise<void> {
  await phoneGuesses.hit(db, phone);
  await phoneGuessesDaily.hit(db, phone);
}
/** Somebody proved the account is theirs and set a new password: the day's guesses start again on its number and its mailbox. */
export async function forgetGuesses(db: Prisma.TransactionClient, account: { phone: string; email: string | null }): Promise<void> {
  for (const name of [account.phone, ...(account.email ? [mailboxKey(account.email)] : [])]) await phoneGuessesDaily.forget(db, name);
}

@Injectable()
export class IdentityService {
  private readonly dummyHash = hashPassword(randomBytes(32).toString('hex'));
  private readonly addresses = new AttemptLimit('login:address', 10, 'Too many login attempts');
  private readonly refreshes = new AttemptLimit('refresh:address', 30, 'Too many attempts');
  constructor(private readonly db: PrismaService) {}

  /** Repeats a lost serialization race, such as a double tap on the sign-in button. */
  async transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try { return await this.db.$transaction(work, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 }); }
      catch (error) {
        if (!writeConflict(error)) throw error;
        if (attempt === 4) throw busy('Busy; try again');
        // Random pauses, so two callers that collided do not collide again at the same moment.
        await new Promise(resolve => setTimeout(resolve, (0.5 + Math.random()) * 20 * 2 ** attempt));
      }
    }
  }

  async login(body: unknown, ip: string) {
    await this.addresses.hit(this.db, ip);
    const input = object(body, ['phone', 'email', 'password', 'keepSignedIn', 'role']), keepSignedIn = staysSignedIn(input.keepSignedIn), side = sideOf(input.role);
    // The apps take the email too: a code proved it, while nobody ever checked the number, and a person who mistyped it
    // at sign-up set new passwords that never opened anything. The app has to say which account on the email is meant.
    const email = input.email === undefined ? null : emailAddress(input.email);
    if (email && (!side || input.phone !== undefined)) throw new BadRequestException('Sign in with a phone, or with an email and the role');
    const name = email ? mailboxKey(email) : phone(input.phone);
    await guessOnPhone(this.db, name);
    const secret = password(input.password);
    // Expired sessions of every account are removed here, so none outlive their end even without the dispatch worker.
    await this.db.authSession.deleteMany({ where: endedSession(new Date()) });
    const rows = email ? await this.onMailbox(email) : await this.onNumber(name, null), all = await this.opened(rows, secret), [user] = side ? all.filter(row => inSide(row, side)) : all;
    // The right password in the wrong app: said only to somebody who knows the password. Without it, a person who reset
    // the password of one account read "wrong password" in the other app, with one account on the number or with two.
    // Still a 401: the apps before 23 December 2026 then say "wrong number or password", and newer ones read the words.
    if (!user && side && all.length) throw new UnauthorizedException(rows.some(row => inSide(row, side)) ? 'This password opens your account in the other app' : 'This account belongs to the other app');
    if (!user) throw new UnauthorizedException('Invalid credentials');
    return this.transaction(async tx => {
      // Recheck after the expensive password verification so a concurrent disable/reset wins.
      const current = await tx.user.findFirst({ where: { id: user.id, isActive: true, passwordHash: user.passwordHash }, select: { id: true, role: true, phone: true, mfa: { select: { enabledAt: true } } } });
      if (!current) throw new UnauthorizedException('Invalid credentials');
      if (!current.mfa?.enabledAt || !secondStepAsked(current.role)) return this.openSession(tx, current, false, 'AUTH_LOGIN', keepSignedIn);
      // The password alone opens nothing: this ticket is only good for the second step.
      const value = ticket(), expiresAt = new Date(Date.now() + 5 * 60_000);
      await tx.identityChallenge.create({ data: { purpose: 'MFA_LOGIN', userId: current.id, phone: current.phone, ticketHash: hashToken(value), expiresAt } });
      return { mfaRequired: true, ticket: value, expiresAt };
    });
  }
  /**
   * The active accounts on this number, on the side asked for, whose password is right; the one that is not a
   * customer's first. Two hashes are always checked, so the time taken does not tell whether the number holds one
   * account, two or none.
   */
  async matching(number: string, secret: string, side: Side | null): Promise<User[]> { return this.opened(await this.onNumber(number, side), secret); }
  private onNumber(number: string, side: Side | null) { return this.db.user.findMany({ where: { phone: number, ...(side ? onSide(side) : {}) }, orderBy: { id: 'asc' }, take: 2 }); }
  /** The customer's and the Rider's account on this mailbox. A shop's or staff member's email never signs in. */
  private async onMailbox(email: string) {
    const found = await Promise.all([UserRole.CUSTOMER, UserRole.RIDER].map(role => accountsAt(this.db, email, { role })));
    return this.db.user.findMany({ where: { id: { in: found.flat().map(row => row.id) } }, orderBy: { id: 'asc' }, take: 2 });
  }
  private async opened(rows: User[], secret: string): Promise<User[]> {
    const dummy = await this.dummyHash;
    const valid = await Promise.all([0, 1].map(index => verifyPassword(secret, rows[index]?.passwordHash ?? dummy)));
    return workerFirst(rows.filter((row, index) => valid[index] && row.isActive));
  }
  async openSession(tx: Prisma.TransactionClient, user: Pick<User, 'id' | 'role'>, mfa: boolean, action = 'AUTH_LOGIN', keepSignedIn = false) {
    const token = ticket(), now = new Date(), refresh = keepSignedIn && appRoles.includes(user.role) ? ticket() : null;
    const expiresAt = new Date(now.getTime() + (refresh ? accessMinutes * 60_000 : sessionHours * 60 * 60 * 1000));
    const refreshExpiresAt = refresh ? new Date(now.getTime() + refreshDays * 86_400_000) : null;
    await tx.authSession.deleteMany({ where: { userId: user.id, ...endedSession(now) } });
    await tx.authSession.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt, mfaAt: mfa ? now : null, lastSeenAt: now, refreshHash: refresh ? hashToken(refresh) : null, refreshExpiresAt } });
    // The oldest sessions beyond the newest few end, so a lost or forgotten device does not stay signed in for ever.
    const kept = await tx.authSession.findMany({ where: { userId: user.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: sessionsPerUser, select: { id: true } });
    await tx.authSession.deleteMany({ where: { userId: user.id, id: { notIn: kept.map(row => row.id) } } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'User', entityId: user.id } });
    return { accessToken: token, tokenType: 'Bearer', expiresAt, ...(refresh ? { refreshToken: refresh, refreshExpiresAt } : {}), ...(mfaRequired(user.role) && !mfa ? { mfaEnrollmentRequired: true } : {}) };
  }

  /**
   * Swaps a refresh token for a new access token and a new refresh token. Once somebody has used the new pair, the old
   * refresh token is over: if it is presented again, someone else may hold a copy, so the whole session ends and its
   * owner signs in again. Before that first use the answer may never have reached the phone (a weak network), so the
   * old token is exchanged again and the pair that nobody used stops working.
   */
  async refresh(body: unknown, ip: string) {
    await this.refreshes.hit(this.db, ip);
    const value = object(body, ['refreshToken']).refreshToken;
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new UnauthorizedException('Sign in again');
    const hash = hashToken(value);
    const result = await this.transaction(async tx => {
      const now = new Date();
      const include = { user: { select: { role: true, isActive: true } } } as const;
      const older = await tx.authSession.findUnique({ where: { previousRefreshHash: hash }, include });
      if (older?.pairUsedAt) {
        await tx.authSession.delete({ where: { id: older.id } });
        await tx.auditLog.create({ data: { ...requestOrigin(), actorId: older.userId, action: 'AUTH_REFRESH_REUSED', entityKind: 'User', entityId: older.userId } });
        return null;
      }
      const session = older ?? await tx.authSession.findUnique({ where: { refreshHash: hash }, include });
      if (!session?.refreshExpiresAt || session.refreshExpiresAt <= now || !session.user.isActive || !appRoles.includes(session.user.role)) return null;
      const token = ticket(), next = ticket(), expiresAt = new Date(now.getTime() + accessMinutes * 60_000), refreshExpiresAt = new Date(now.getTime() + refreshDays * 86_400_000);
      await tx.authSession.update({ where: { id: session.id }, data: { tokenHash: hashToken(token), expiresAt, refreshHash: hashToken(next), previousRefreshHash: hash, pairUsedAt: null, refreshExpiresAt, lastSeenAt: now } });
      return { accessToken: token, tokenType: 'Bearer', expiresAt, refreshToken: next, refreshExpiresAt };
    });
    if (!result) throw new UnauthorizedException('Sign in again');
    return result;
  }

  async authenticate(header: string | string[] | undefined) {
    if (typeof header !== 'string' || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw new UnauthorizedException();
    const session = await this.db.authSession.findUnique({ where: { tokenHash: hashToken(header.slice(7)) }, include: { user: { select: { ...principalSelect, isActive: true } } } });
    const now = Date.now();
    if (!session || session.expiresAt.getTime() <= now || !session.user.isActive) throw new UnauthorizedException();
    if (isStaff(session.user.role) && session.lastSeenAt.getTime() <= now - staffIdleMinutes * 60_000) {
      await this.db.authSession.deleteMany({ where: { id: session.id } });
      throw new UnauthorizedException('Signed out after 30 minutes without activity');
    }
    // One write a minute at most per session, not one per request, and one at the first use of a renewed pair (refresh).
    const firstUse = session.previousRefreshHash !== null && !session.pairUsedAt;
    if (firstUse || session.lastSeenAt.getTime() <= now - 60_000) await this.db.authSession.updateMany({ where: { id: session.id, tokenHash: session.tokenHash }, data: { lastSeenAt: new Date(now), ...(firstUse ? { pairUsedAt: new Date(now) } : {}) } });
    const { isActive: _, ...principal } = session.user;
    return { principal, sessionId: session.id, firstStepOnly: mfaRequired(principal.role) && !session.mfaAt };
  }

  /** Ends this session and the notifications of the phone or browser it registered, also when that could not be done first. */
  async logout(request: AuthRequest): Promise<void> {
    await this.db.$transaction(async tx => {
      await tx.deviceToken.deleteMany({ where: { userId: request.principal.id, sessionId: request.sessionId } });
      await tx.authSession.deleteMany({ where: { id: request.sessionId, userId: request.principal.id } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: request.principal.id, action: 'AUTH_LOGOUT', entityKind: 'User', entityId: request.principal.id } });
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
