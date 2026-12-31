import { BadRequestException, Body, ConflictException, Controller, Logger, ForbiddenException, Get, Header, HttpCode, HttpException, Injectable, Module, Patch, Post, Req, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { IdentityPurpose, Prisma, User, UserRole } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { endedOrderStatuses } from '../cod/live-config';
import { PrismaService } from '../database/prisma.service';
import { object, password, phone, text } from '../validation';
import { AttemptLimit, AuthRequest, endSessions, FirstStep, forgetGuesses, guessOnPhone, IdentityService, isStaff, mfaRequired, onSide, Public, secondStepAsked, sessionStillOpen, sideOf, workerFirst } from './identity';
import { hashPassword, hashToken, verifyPassword } from './password';
import { emailAllowance, emailReady, passwordChanged, sendEmail } from './email';
import { googleIdentity } from './google';
import { base32, codeHash, matchTotp, normalCode, numberCode, sameHash, seal, spokenCode, ticket, unseal } from './secrets';
import { requestOrigin } from '../request-context';
import { dropRiderPhotos } from '../media/rider-photos';
import { leaveClinics } from '../clinics/clinic-leave';
import { longEnough, newPassword, notPhone, passwordMinimum } from './password-policy';

type Db = Prisma.TransactionClient;
/**
 * A phone account's codes go to the email on that account (owner, 18 December 2026: no SMS; email instead): a shop
 * (or a customer or Rider) who forgot the password types the phone and gets the code by email, and a phone change is
 * confirmed by a code sent to the account's own email. Sign-up is by email (email-accounts.ts).
 */
type Code = 'RECOVER' | 'CHANGE_PHONE';
const codePurposes: Code[] = ['RECOVER', 'CHANGE_PHONE'];
const minute = 60_000, maxAttempts = 5;
const invalidCode = () => new BadRequestException('Invalid or expired code');
/** Activation answers the same for a wrong code and for a password shorter than the account's role allows. */
const activationRefused = () => new BadRequestException('Invalid or expired code, or a password shorter than this account needs');
const invalidTicket = () => new BadRequestException('This step expired; start again');
/** A number may hold a customer account and one other account (identity.ts, `Side`): taken means taken on that side. */
const phoneTaken = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' ? new ConflictException('This phone already has an account') : error;

const ticketValue = (value: unknown): string => { if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw invalidTicket(); return value; };

@Injectable()
export class AccountService {
  private readonly attempts = new AttemptLimit('account', 20, 'Too many attempts');
  private readonly logger = new Logger('Accounts');
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService) {}
  private audit(tx: Db, actorId: string, action: string) { return tx.auditLog.create({ data: { ...requestOrigin(), actorId, action, entityKind: 'User', entityId: actorId } }); }
  private async challenge(tx: Db, data: { purpose: IdentityPurpose; phone: string; userId?: string; forUserId?: string; expiresAt: Date; createdAt: Date }, code: string) {
    // The id is part of the stored hash, so the row exists before its hash is known.
    const row = await tx.identityChallenge.create({ data: { ...data, codeHash: hashToken(ticket()) }, select: { id: true } });
    await tx.identityChallenge.update({ where: { id: row.id }, data: { codeHash: codeHash(row.id, code) } });
    return row.id;
  }

  /**
   * The answer is the same whether or not the phone has an account, and whether or not that account has an email: the
   * code is only sent where it belongs. A phone change needs an email on the signed-in account (409 otherwise).
   */
  async sendCode(purpose: Code, rawPhone: unknown, ip: string, userId?: string, rawSide?: unknown) {
    await this.attempts.hit(this.db, ip);
    const number = phone(rawPhone), side = sideOf(rawSide);
    if (!emailReady()) throw new ServiceUnavailableException('Email codes are not enabled');
    // One phone may hold a customer and a Rider/shop account (#244): the code goes to one of them, and recover()
    // changes that one only (forUserId).
    const owner = userId ? null : workerFirst(await this.db.user.findMany({ where: { phone: number, isActive: true, ...(side ? onSide(side) : {}) }, select: { id: true, role: true, email: true }, take: 2 }))[0];
    const to = userId
      ? (await this.db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } })).email
      : owner && !isStaff(owner.role) ? owner.email : null;
    if (userId && !to) throw new ConflictException('Add an email to your account first');
    await emailAllowance(this.db, ip);
    const code = numberCode(), now = new Date(), expiresAt = new Date(now.getTime() + 10 * minute);
    // Phones that only asked for a code are not kept.
    await this.db.identityChallenge.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 7 * 24 * 60 * minute) } } });
    const challengeId = await this.identity.transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${'code:' + number}, 0))`;
      const recent = await tx.identityChallenge.findMany({ where: { phone: number, purpose: { in: codePurposes }, createdAt: { gt: new Date(now.getTime() - 60 * minute) } }, select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 5 });
      if (recent.length >= 5) throw new HttpException('Too many codes this hour; try again later', 429);
      if (recent[0] && now.getTime() - recent[0].createdAt.getTime() < minute) throw new HttpException('Wait before asking for another code', 429);
      await tx.identityChallenge.updateMany({ where: { phone: number, purpose, consumedAt: null }, data: { consumedAt: now } });
      return this.challenge(tx, { purpose, phone: number, userId, forUserId: to && owner ? owner.id : undefined, expiresAt, createdAt: now }, code);
    });
    if (to) {
      const what = purpose === 'RECOVER' ? 'كود تغيير كلمة المرور' : 'كود تأكيد رقم الموبايل الجديد';
      // Sent after the answer, so how long it takes does not tell whether the phone has an account with an email.
      void sendEmail({ to, subject: `كود طيارك: ${code}`, text: `${what} في طيارك: ${code}\nالكود صالح 10 دقايق.\n\nماتقولش الكود لحد، وطيارك عمره ما هيطلبه منك. لو مش انت اللي طلبته، سيب الرسالة.` })
        .catch(error => this.logger.warn({ event: 'email.code.failed', reason: (error as { code?: string })?.code ?? 'unknown' }));
    }
    return { challengeId, expiresAt, resendAt: new Date(now.getTime() + minute), delivery: 'EMAIL' as const };
  }
  /**
   * A right code gives a ticket. Checked again before that ticket is used (its answer may never have arrived), the same
   * code gives a new ticket in place of the first one, which still ends when the first one would have.
   */
  async verifyCode(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['challengeId', 'code']), id = text(input.challengeId, 'challengeId', 64), code = text(input.code, 'code', 12);
    const value = ticket(), now = new Date();
    // A wrong guess must stay counted, so it is committed rather than thrown inside the transaction.
    const expiresAt = await this.identity.transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "IdentityChallenge" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.identityChallenge.findFirst({ where: { id, purpose: { in: codePurposes }, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: maxAttempts } } });
      if (!row?.codeHash) return null;
      if (!sameHash(row.codeHash, codeHash(id, code))) { await tx.identityChallenge.update({ where: { id }, data: { attempts: { increment: 1 } } }); return null; }
      const until = row.verifiedAt ? row.expiresAt : new Date(now.getTime() + 15 * minute);
      await tx.identityChallenge.update({ where: { id }, data: { verifiedAt: row.verifiedAt ?? now, ticketHash: hashToken(value), expiresAt: until } });
      return until;
    });
    if (!expiresAt) throw invalidCode();
    return { ticket: value, expiresAt };
  }
  private async useTicket(tx: Db, value: string, purpose: Code, userId: string | null = null) {
    const row = await tx.identityChallenge.findFirst({ where: { ticketHash: hashToken(value), purpose, userId, verifiedAt: { not: null }, consumedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, phone: true, forUserId: true } });
    if (!row || (await tx.identityChallenge.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } })).count !== 1) throw invalidTicket();
    return row;
  }
  private async setPassword(tx: Db, userId: string, passwordHash: string, keepSession?: string) {
    await tx.user.update({ where: { id: userId }, data: { passwordHash, passwordSetAt: new Date(), version: { increment: 1 } } });
    await endSessions(tx, userId, keepSession);
    await tx.identityChallenge.updateMany({ where: { OR: [{ userId }, { forUserId: userId }], consumedAt: null }, data: { consumedAt: new Date() } });
  }

  /** Staff cannot recover by phone alone: an administrator verifies them and gives a new setup code. */
  async recover(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['ticket', 'password', 'role']), side = sideOf(input.role), value = ticketValue(input.ticket), secret = newPassword(input.password), passwordHash = await hashPassword(secret);
    const user = await this.identity.transaction(async tx => {
      const { phone: number, forUserId } = await this.useTicket(tx, value, 'RECOVER');
      // Only the account whose email received the code. A side named here may confirm it, never choose another account.
      const user = forUserId ? await tx.user.findFirst({ where: { id: forUserId, phone: number, isActive: true, ...(side ? onSide(side) : {}) }, select: { id: true, role: true, email: true, phone: true } }) : null;
      if (!user || isStaff(user.role)) throw new ConflictException('This account cannot be recovered by phone');
      notPhone(secret, number);
      longEnough(secret, user.role);
      await this.setPassword(tx, user.id, passwordHash);
      await this.audit(tx, user.id, 'PASSWORD_RECOVERED');
      await forgetGuesses(tx, user);
      return user;
    });
    if (user.email && (user.role === 'CUSTOMER' || user.role === 'RIDER' || user.role === 'MERCHANT')) void passwordChanged(user.email, user.role, user.phone);
  }
  /** First password of an account made by staff, or a new one after staff verified the person. */
  async activate(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['phone', 'code', 'password']), number = phone(input.phone), code = text(input.code, 'code', 20), secret = newPassword(input.password, number), passwordHash = await hashPassword(secret);
    const ok = await this.identity.transaction(async tx => {
      // A number may hold two accounts, each with its own code (one open code per account): the code says which.
      const open = await tx.identityChallenge.findMany({ where: { purpose: 'SETUP', phone: number, consumedAt: null, expiresAt: { gt: new Date() }, user: { phone: number, isActive: true } }, orderBy: { createdAt: 'desc' }, take: 2, include: { user: { select: { role: true, email: true } } } });
      // The role's length comes first, and both refusals answer the same: a short password must never tell that a
      // guessed code was right. Wrong guesses are limited by address, not counted on the code: it has 50 random bits,
      // and counting would let anybody who knows the phone number destroy it.
      const found = open.find(row => row.codeHash && row.userId && row.user && secret.length >= passwordMinimum(row.user.role) && sameHash(row.codeHash, codeHash(row.id, code)));
      if (!found?.userId) return false;
      await this.setPassword(tx, found.userId, passwordHash);
      await this.audit(tx, found.userId, 'ACCOUNT_ACTIVATED');
      await forgetGuesses(tx, { phone: number, email: found.user?.email ?? null });
      return true;
    });
    if (!ok) throw activationRefused();
  }
  /** For account administration. The code is returned once and never stored in clear. */
  async issueSetupCode(tx: Db, user: Pick<User, 'id' | 'phone'>) {
    const setupCode = spokenCode(), createdAt = new Date(), expiresAt = new Date(createdAt.getTime() + 72 * 60 * minute);
    await tx.identityChallenge.updateMany({ where: { userId: user.id, consumedAt: null }, data: { consumedAt: createdAt } });
    await this.challenge(tx, { purpose: 'SETUP', phone: user.phone, userId: user.id, expiresAt, createdAt }, setupCode);
    return { setupCode, expiresAt };
  }

  async account(id: string, sessionId: string) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id }, select: { id: true, phone: true, displayName: true, role: true, createdAt: true, googleSub: true, passwordSetAt: true,
      mfa: { select: { enabledAt: true, _count: { select: { codes: { where: { usedAt: null } } } } } },
      sessions: { where: sessionStillOpen(new Date()), select: { id: true, createdAt: true, expiresAt: true, refreshExpiresAt: true }, orderBy: { createdAt: 'desc' }, take: 20 } } });
    const { mfa, sessions, googleSub, passwordSetAt, ...view } = user;
    // An account made with Google has no password until its owner sets one: the apps then confirm with Google instead.
    return { ...view, google: !!googleSub, hasPassword: !googleSub || !!passwordSetAt, mfa: { available: !this.appRole(view.role) && secondStepAsked(view.role), required: mfaRequired(view.role), enabled: !!mfa?.enabledAt, recoveryCodesLeft: mfa?.enabledAt ? mfa._count.codes : 0 },
      sessions: sessions.map(({ id: session, createdAt, expiresAt, refreshExpiresAt }) => ({ createdAt, expiresAt: refreshExpiresAt ?? expiresAt, current: session === sessionId })) };
  }
  /** The phone apps have no second step, so it is offered only to the roles of the web portal (staff: while it is asked of them). */
  private appRole(role: UserRole) { return role === 'CUSTOMER' || role === 'RIDER'; }
  /**
   * Proves that the person at the screen owns the account, not only an open session: the password, or a Google token
   * made in the last ten minutes for the Google account that opens this one.
   */
  private async owner(req: AuthRequest, raw: unknown, googleToken?: unknown) {
    await this.attempts.hit(this.db, req.principal.id);
    if (googleToken !== undefined) {
      if (raw !== undefined) throw new BadRequestException('Send a password or a Google token, not both');
      const other = () => new BadRequestException('Confirm with the Google account that opens this account');
      // Not a 401: the apps read that as the end of a session that is still good.
      const person = await googleIdentity(googleToken).catch(error => { throw error instanceof UnauthorizedException ? other() : error; }), user = await this.db.user.findUniqueOrThrow({ where: { id: req.principal.id } });
      if (!user.googleSub || user.googleSub !== person.sub || person.issuedAt < Date.now() - 10 * minute) throw other();
      return user;
    }
    const secret = password(raw), user = await this.db.user.findUniqueOrThrow({ where: { id: req.principal.id } });
    if (!await verifyPassword(secret, user.passwordHash)) throw new BadRequestException('The current password is wrong');
    return user;
  }
  private async lockOwner(tx: Db, user: User) {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
    if (!await tx.user.findFirst({ where: { id: user.id, isActive: true, passwordHash: user.passwordHash }, select: { id: true } })) throw new UnauthorizedException();
  }
  async rename(req: AuthRequest, body: unknown) {
    const displayName = text(object(body, ['displayName']).displayName, 'displayName', 80), id = req.principal.id;
    await this.identity.transaction(async tx => { await tx.user.update({ where: { id }, data: { displayName, version: { increment: 1 } } }); await this.audit(tx, id, 'PROFILE_RENAMED'); });
    return this.account(id, req.sessionId);
  }
  async changePassword(req: AuthRequest, body: unknown) {
    const input = object(body, ['currentPassword', 'newPassword', 'googleToken']), next = longEnough(newPassword(input.newPassword), req.principal.role), user = await this.owner(req, input.currentPassword, input.googleToken);
    if (input.currentPassword === next) throw new BadRequestException('Choose a different password');
    notPhone(next, user.phone);
    const passwordHash = await hashPassword(next);
    await this.identity.transaction(async tx => { await this.lockOwner(tx, user); await this.setPassword(tx, user.id, passwordHash, req.sessionId); await this.audit(tx, user.id, 'PASSWORD_CHANGED'); });
  }
  async phoneCode(req: AuthRequest, body: unknown) {
    const input = object(body, ['phone', 'password', 'googleToken']);
    await this.owner(req, input.password, input.googleToken);
    return this.sendCode('CHANGE_PHONE', input.phone, req.ip ?? 'unknown', req.principal.id);
  }
  async changePhone(req: AuthRequest, body: unknown) {
    const value = ticketValue(object(body, ['ticket']).ticket), id = req.principal.id;
    try {
      await this.identity.transaction(async tx => {
        const { phone: number } = await this.useTicket(tx, value, 'CHANGE_PHONE', id);
        await tx.user.update({ where: { id }, data: { phone: number, version: { increment: 1 } } });
        await endSessions(tx, id, req.sessionId);
        await this.audit(tx, id, 'PHONE_CHANGED');
      });
    } catch (error) { throw phoneTaken(error); }
    return this.account(id, req.sessionId);
  }
  /**
   * Account deletion (roadmap F5e; Google Play requires it in the app and on the web). Customers and Riders delete
   * their own account; shops and staff ask an administrator, who disables it.
   * - Refused while something is still open: a customer's undelivered order or order-anything request, or a Rider's active
   *   one, goods cash, commission or fault charge. The delivery fees a Rider earned are theirs and never count.
   * - Personal fields are replaced (name, phone), and saved addresses, the cart, sessions, codes and two-step sign-in
   *   are removed. The Rider stops sharing a position, and their last position and the pictures of their face are cleared.
   * - Orders, the cash ledger, the audit log and support threads keep the account's ID only, as a pseudonym, for the
   *   retention period (owner decision D7, docs/production/PRIVACY.md). The phone number can sign up again.
   */
  async deleteAccount(req: AuthRequest, body: unknown) {
    const input = object(body, ['password', 'confirm', 'googleToken']);
    if (input.confirm !== 'DELETE') throw new BadRequestException('Confirm with DELETE');
    const user = await this.owner(req, input.password, input.googleToken);
    await this.erase(user);
  }
  /** The same, from the public web page (phone and password instead of a session). Each try is a password guess on
   *  the phone, counted with sign-in (10 a minute, 50 a day per number), besides the limit per address. */
  async deleteWithPassword(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['phone', 'password', 'confirm', 'role']);
    if (input.confirm !== 'DELETE') throw new BadRequestException('Confirm with DELETE');
    const number = phone(input.phone), side = sideOf(input.role);
    await guessOnPhone(this.db, number);
    const secret = password(input.password);
    const found = await this.identity.matching(number, secret, side);
    if (!found.length) throw new UnauthorizedException('Invalid credentials');
    // The same password on both accounts of one number: the page must say which one goes.
    if (found.length > 1) throw new ConflictException('Choose the customer or the Rider account');
    await this.erase(found[0]!);
  }
  private async erase(user: User) {
    if (!['CUSTOMER', 'RIDER'].includes(user.role)) throw new ForbiddenException('Ask an administrator to close this account');
    const scrambled = await hashPassword(randomBytes(48).toString('hex'));
    await this.identity.transaction(async tx => {
      await this.lockOwner(tx, user);
      // A disputed real order was delivered: it waits only for its open support request, not for ever.
      if (user.role === 'CUSTOMER' && await tx.order.count({ where: { customerId: user.id, OR: [{ status: { notIn: endedOrderStatuses } }, { status: 'DISPUTED', OR: [{ isSandbox: true }, { supportTickets: { some: { status: { not: 'RESOLVED' } } } }] }] } })) throw new ConflictException('Wait until your open orders are delivered or cancelled');
      if (user.role === 'CUSTOMER') { await this.anythingFinished(tx, user.id); await leaveClinics(tx, user.id); }
      if (user.role === 'RIDER') {
        const rider = await tx.rider.findUnique({ where: { userId: user.id } });
        if (rider) {
          if (await tx.dispatchAssignment.count({ where: { active: true, route: { riderId: rider.id } } }) || await tx.anythingOrder.count({ where: { riderId: rider.id, status: { in: ['ACCEPTED', 'PURCHASED'] } } })) throw new ConflictException('Finish or hand back your orders first');
          // What is still open (docs/production/LEDGER.md): goods money that does not come out even, whoever is owed it,
          // and unpaid commission or fault charges. net_cash also holds the fees the Rider keeps, so it says nothing here.
          const [open] = await tx.$queryRaw<{ goods: bigint; commission: bigint; charges: bigint }[]>`
            SELECT goods_collected_piasters + goods_refunded_by_shops_piasters + refusals_reimbursed_piasters - goods_paid_to_shops_piasters AS goods,
                   commission_outstanding_piasters AS commission, charges_outstanding_piasters AS charges
              FROM tayarak_cash_ledger_rider_position(${rider.id})`;
          if (open && (open.goods !== 0n || open.commission > 0n || open.charges > 0n)) throw new ConflictException('Settle your cash with Tayarak first');
          await tx.rider.update({ where: { id: rider.id }, data: { status: 'INACTIVE', online: false, latitude: null, longitude: null, locationAt: null, locationConsentAt: null, operationVersion: { increment: 1 } } });
          await dropRiderPhotos(tx, rider.id, user.id, 'Account deleted');
        }
      }
      await endSessions(tx, user.id);
      // Only this account's codes: the number and the email may hold another account too (identity.ts, `Side`), and its
      // codes stay good. A code that names no account goes with the number.
      await tx.identityChallenge.deleteMany({ where: { OR: [{ userId: user.id }, { forUserId: user.id }, { phone: user.phone, userId: null, forUserId: null }] } });
      if (user.email && !await tx.user.count({ where: { email: user.email, id: { not: user.id } } })) await tx.emailChallenge.deleteMany({ where: { email: user.email } });
      await tx.joinRequest.updateMany({ where: { userId: user.id }, data: { userId: null, name: 'حساب محذوف', phone: '+10000000000', email: null, note: null, status: 'DECLINED' } });
      await tx.customerAddress.deleteMany({ where: { customerId: user.id } });
      await tx.favorite.deleteMany({ where: { customerId: user.id } });
      await tx.cartItem.deleteMany({ where: { cart: { customerId: user.id } } });
      // A pharmacy's invoice nobody will order any more; its medicines go with the retention period (PHARMACY_INVOICES.md).
      await tx.pharmacyInvoice.updateMany({ where: { customerId: user.id, status: 'SENT' }, data: { status: 'CANCELLED', cartId: null, closedAt: new Date(), version: { increment: 1 } } });
      await tx.userMfa.deleteMany({ where: { userId: user.id } });
      // Ratings stay, so a shop's average does not change; the words of the person do not.
      await tx.review.updateMany({ where: { authorId: user.id }, data: { comment: null } });
      await tx.user.update({ where: { id: user.id }, data: { phone: `deleted:${user.id}`, email: null, googleSub: null, displayName: 'حساب محذوف', passwordHash: scrambled, isActive: false, deletedAt: new Date(), version: { increment: 1 } } });
      await this.audit(tx, user.id, 'ACCOUNT_DELETED');
    });
  }
  /** The order-anything side of `erase`, by the same rule as orders: a disputed request waits for its support ticket. */
  private async anythingFinished(tx: Db, customerId: string) {
    const rows = await tx.anythingOrder.findMany({ where: { customerId, status: { in: ['OPEN', 'ACCEPTED', 'PURCHASED', 'DISPUTED'] } }, select: { id: true, status: true } });
    const disputed = rows.filter(row => row.status === 'DISPUTED');
    // The ticket names its request at the start of the first message (anything-orders.ts, `receipt`).
    if (disputed.length < rows.length || disputed.length && await tx.supportTicket.count({ where: { openedById: customerId, status: { not: 'RESOLVED' }, messages: { some: { OR: disputed.map(row => ({ body: { startsWith: `Order anything ${row.id}` } })) } } } })) throw new ConflictException('Wait until your open orders are delivered or cancelled');
  }
  async endOtherSessions(req: AuthRequest) {
    const id = req.principal.id;
    await this.identity.transaction(async tx => { await endSessions(tx, id, req.sessionId); await this.audit(tx, id, 'OTHER_SESSIONS_ENDED'); });
  }

  async startMfa(req: AuthRequest, body: unknown) {
    if (this.appRole(req.principal.role)) throw new ForbiddenException();
    if (!secondStepAsked(req.principal.role)) throw new ConflictException('Two-step sign-in is off for staff accounts');
    const user = await this.owner(req, object(body, ['password']).password), secret = randomBytes(20), secretBox = seal(secret, user.id);
    await this.identity.transaction(async tx => {
      await this.lockOwner(tx, user);
      if ((await tx.userMfa.findUnique({ where: { userId: user.id } }))?.enabledAt) throw new ConflictException('Two-step sign-in is already on');
      await tx.userMfa.upsert({ where: { userId: user.id }, create: { userId: user.id, secretBox }, update: { secretBox, lastStep: 0, createdAt: new Date() } });
    });
    const encoded = base32(secret);
    return { secret: encoded, uri: `otpauth://totp/${encodeURIComponent('Tayarak:' + user.phone)}?secret=${encoded}&issuer=Tayarak&algorithm=SHA1&digits=6&period=30` };
  }
  private async newRecoveryCodes(tx: Db, userId: string) {
    const recoveryCodes = Array.from({ length: 8 }, spokenCode);
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.mfaRecoveryCode.createMany({ data: recoveryCodes.map(code => ({ userId, codeHash: codeHash(userId, code) })) });
    return { recoveryCodes };
  }
  async confirmMfa(req: AuthRequest, body: unknown) {
    await this.attempts.hit(this.db, req.principal.id);
    const code = text(object(body, ['code']).code, 'code', 12), id = req.principal.id;
    return this.identity.transaction(async tx => {
      await tx.$queryRaw`SELECT "userId" FROM "UserMfa" WHERE "userId" = ${id} FOR UPDATE`;
      const row = await tx.userMfa.findFirst({ where: { userId: id, enabledAt: null, createdAt: { gt: new Date(Date.now() - 15 * minute) } } });
      const step = row && matchTotp(unseal(row.secretBox, id), code, row.lastStep);
      if (!step) throw invalidCode();
      await tx.userMfa.update({ where: { userId: id }, data: { enabledAt: new Date(), lastStep: step } });
      await endSessions(tx, id, req.sessionId);
      await tx.authSession.update({ where: { id: req.sessionId }, data: { mfaAt: new Date() } });
      await this.audit(tx, id, 'MFA_ENABLED');
      return this.newRecoveryCodes(tx, id);
    });
  }
  private async secondStep(tx: Db, userId: string, code: string): Promise<boolean> {
    await tx.$queryRaw`SELECT "userId" FROM "UserMfa" WHERE "userId" = ${userId} FOR UPDATE`;
    const row = await tx.userMfa.findFirst({ where: { userId, enabledAt: { not: null } } });
    if (!row) return false;
    const step = matchTotp(unseal(row.secretBox, userId), code, row.lastStep);
    if (step) { await tx.userMfa.update({ where: { userId }, data: { lastStep: step } }); return true; }
    return normalCode(code).length === 10 && (await tx.mfaRecoveryCode.updateMany({ where: { userId, codeHash: codeHash(userId, code), usedAt: null }, data: { usedAt: new Date() } })).count === 1;
  }
  async finishLogin(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['ticket', 'code']), value = ticketValue(input.ticket), code = text(input.code, 'code', 20);
    const result = await this.identity.transaction(async tx => {
      const row = await tx.identityChallenge.findFirst({ where: { ticketHash: hashToken(value), purpose: 'MFA_LOGIN', consumedAt: null, expiresAt: { gt: new Date() } }, include: { user: { select: { id: true, role: true, isActive: true } } } });
      if (!row?.user?.isActive) return 'TICKET' as const;
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${row.user.id} FOR UPDATE`;
      if (row.attempts >= maxAttempts || await this.tooManySteps(tx, row.user.id)) return 'LIMIT' as const;
      if (!await this.secondStep(tx, row.user.id, code)) { await tx.identityChallenge.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } }); return 'CODE' as const; }
      await tx.identityChallenge.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
      return this.identity.openSession(tx, row.user, true);
    });
    if (result === 'LIMIT') throw new HttpException('Too many wrong codes', 429);
    if (result === 'TICKET') throw invalidTicket();
    if (result === 'CODE') throw invalidCode();
    return result;
  }
  /** At most ten wrong second steps per account in 15 minutes, whatever the address, the number of sign-ins or the screen. */
  private async tooManySteps(tx: Db, userId: string) {
    const { _sum } = await tx.identityChallenge.aggregate({ where: { userId, purpose: 'MFA_LOGIN', createdAt: { gt: new Date(Date.now() - 15 * minute) } }, _sum: { attempts: true } });
    return (_sum.attempts ?? 0) >= 10;
  }
  /** The second step of somebody who is already signed in. A wrong code must stay recorded, so it is answered after the transaction. */
  private async confirmed<T>(user: User, code: string, work: (tx: Db) => Promise<T>): Promise<T> {
    const result = await this.identity.transaction(async tx => {
      await this.lockOwner(tx, user);
      if (await this.tooManySteps(tx, user.id)) return { refused: 'LIMIT' as const };
      if (await this.secondStep(tx, user.id, code)) return { value: await work(tx) };
      const createdAt = new Date();
      await tx.identityChallenge.create({ data: { purpose: 'MFA_LOGIN', phone: user.phone, userId: user.id, ticketHash: hashToken(randomBytes(32).toString('hex')), attempts: 1, createdAt, consumedAt: createdAt, expiresAt: new Date(createdAt.getTime() + 15 * minute) } });
      return { refused: 'CODE' as const };
    });
    if ('value' in result) return result.value as T;
    throw result.refused === 'LIMIT' ? new HttpException('Too many wrong codes', 429) : invalidCode();
  }
  async renewRecoveryCodes(req: AuthRequest, body: unknown) {
    const input = object(body, ['password', 'code']), code = text(input.code, 'code', 20), user = await this.owner(req, input.password);
    return this.confirmed(user, code, async tx => {
      await this.audit(tx, user.id, 'MFA_RECOVERY_CODES_RENEWED');
      return this.newRecoveryCodes(tx, user.id);
    });
  }
  async disableMfa(req: AuthRequest, body: unknown) {
    const input = object(body, ['password', 'code']), code = text(input.code, 'code', 20), user = await this.owner(req, input.password);
    if (mfaRequired(user.role)) throw new ConflictException('Two-step sign-in is required for this account');
    await this.confirmed(user, code, async tx => {
      await tx.userMfa.delete({ where: { userId: user.id } });
      await this.audit(tx, user.id, 'MFA_DISABLED');
    });
  }
}

const address = (req: AuthRequest) => req.ip ?? 'unknown';
@Controller('api/auth')
class AccountController {
  constructor(private readonly identity: IdentityService, private readonly accounts: AccountService) {}
  @Public() @Post('login') @HttpCode(200) @Header('Cache-Control', 'no-store') login(@Body() b: unknown, @Req() r: AuthRequest) { return this.identity.login(b, address(r)); }
  @Public() @Post('refresh') @HttpCode(200) @Header('Cache-Control', 'no-store') refresh(@Body() b: unknown, @Req() r: AuthRequest) { return this.identity.refresh(b, address(r)); }
  @Public() @Post('login/second-step') @HttpCode(200) @Header('Cache-Control', 'no-store') finish(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.finishLogin(b, address(r)); }
  @Public() @Post('recovery/code') @HttpCode(200) @Header('Cache-Control', 'no-store') recoveryCode(@Body() b: unknown, @Req() r: AuthRequest) { const input = object(b, ['phone', 'role']); return this.accounts.sendCode('RECOVER', input.phone, address(r), undefined, input.role); }
  @Public() @Post('code/verify') @HttpCode(200) @Header('Cache-Control', 'no-store') verify(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.verifyCode(b, address(r)); }
  @Public() @Post('recovery') @HttpCode(204) recover(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.recover(b, address(r)); }
  @Public() @Post('activate') @HttpCode(204) activate(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.activate(b, address(r)); }

  @FirstStep() @Get('me') @Header('Cache-Control', 'no-store') me(@Req() r: AuthRequest) { return r.principal; }
  @FirstStep() @Post('logout') @HttpCode(204) @Header('Cache-Control', 'no-store') logout(@Req() r: AuthRequest) { return this.identity.logout(r); }
  @FirstStep() @Get('account') @Header('Cache-Control', 'no-store') account(@Req() r: AuthRequest) { return this.accounts.account(r.principal.id, r.sessionId); }
  @Patch('account') @Header('Cache-Control', 'no-store') rename(@Req() r: AuthRequest, @Body() b: unknown) { return this.accounts.rename(r, b); }
  @Post('password') @HttpCode(204) changePassword(@Req() r: AuthRequest, @Body() b: unknown) { return this.accounts.changePassword(r, b); }
  @Post('phone/code') @HttpCode(200) @Header('Cache-Control', 'no-store') phoneCode(@Req() r: AuthRequest, @Body() b: unknown) { return this.accounts.phoneCode(r, b); }
  @Post('phone') @HttpCode(200) @Header('Cache-Control', 'no-store') changePhone(@Req() r: AuthRequest, @Body() b: unknown) { return this.accounts.changePhone(r, b); }
  @FirstStep() @Post('account/deletion') @HttpCode(204) deleteAccount(@Req() r: AuthRequest, @Body() b: unknown) { return this.accounts.deleteAccount(r, b); }
  @Public() @Post('account/deletion-by-password') @HttpCode(204) @Header('Cache-Control', 'no-store') deleteByPassword(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.deleteWithPassword(b, address(r)); }
  @Post('sessions/end-others') @HttpCode(204) endOthers(@Req() r: AuthRequest) { return this.accounts.endOtherSessions(r); }
  @FirstStep() @Post('mfa/start') @HttpCode(200) @Header('Cache-Control', 'no-store') startMfa(@Req() r: AuthRequest, @Body() b: unknown) { return this.accounts.startMfa(r, b); }
  @FirstStep() @Post('mfa/confirm') @HttpCode(200) @Header('Cache-Control', 'no-store') confirmMfa(@Req() r: AuthRequest, @Body() b: unknown) { return this.accounts.confirmMfa(r, b); }
  @Post('mfa/recovery-codes') @HttpCode(200) @Header('Cache-Control', 'no-store') renew(@Req() r: AuthRequest, @Body() b: unknown) { return this.accounts.renewRecoveryCodes(r, b); }
  @Post('mfa/disable') @HttpCode(204) disable(@Req() r: AuthRequest, @Body() b: unknown) { return this.accounts.disableMfa(r, b); }
}
@Module({ controllers: [AccountController], providers: [AccountService], exports: [AccountService] })
export class AccountModule {}
