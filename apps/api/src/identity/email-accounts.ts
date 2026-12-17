import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpCode, HttpException, Injectable, Logger, Module, NotFoundException, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, VehicleType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { joinPhone } from '../management/join-requests';
import { requestOrigin } from '../request-context';
import { object, text } from '../validation';
import { emailAddress, emailAllowance, emailReady, sendEmail } from './email';
import { AttemptLimit, AuthRequest, IdentityService, phoneGuessesDaily, Public } from './identity';
import { hashPassword, hashToken } from './password';
import { longEnough, newPassword, notPhone } from './password-policy';
import { codeHash, sameHash, numberCode, ticket } from './secrets';
import { attachReferral } from '../referrals/engine';

/**
 * Accounts by email code (docs/production/RIDER_SIGN_UP.md, CUSTOMER_SIGN_UP.md): a Rider or a customer makes their own
 * account, and either of them with an email sets a new password.
 *
 * - The code proves the mailbox, not the phone. So the new Rider gets no offers until staff of the region, who call the
 *   phone, accept the request on the join page (management/join-requests.ts). A customer may order at once (owner
 *   decision, 14 December 2026): no first-order limit, and the phone stays unproved until SMS codes exist.
 * - Asking for a code answers the same whether or not the address has an account; only the mailbox learns which.
 */
type Db = Prisma.TransactionClient;
type Purpose = 'RIDER_SIGN_UP' | 'CUSTOMER_SIGN_UP' | 'RECOVER';
const minute = 60_000, maxAttempts = 5;
const taken = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' ? new ConflictException('This phone or email already has an account') : error;
const invalidTicket = () => new BadRequestException('This step expired; start again');
const recoverable = { isActive: true, role: { in: ['RIDER', 'CUSTOMER'] } } satisfies Prisma.UserWhereInput;
/**
 * One email may hold one customer account and one Rider account (owner, 15 December 2026): a Rider may also order as a
 * customer. The app says which of the two it is (`role`); an older app that does not say works while the address
 * holds only one account.
 */
function sideOf(value: unknown): 'RIDER' | 'CUSTOMER' | null {
  if (value === undefined || value === null) return null;
  if (value !== 'RIDER' && value !== 'CUSTOMER') throw new BadRequestException('Invalid role');
  return value;
}
const sameSide = (side: 'RIDER' | 'CUSTOMER') => side === 'CUSTOMER' ? { role: 'CUSTOMER' as const } : { role: { not: 'CUSTOMER' as const } };

@Injectable()
export class EmailAccounts {
  private readonly attempts = new AttemptLimit('account', 20, 'Too many attempts');
  private readonly logger = new Logger('EmailAccounts');
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService) {}

  async sendCode(purpose: Purpose, body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['email', 'role']), email = emailAddress(input.email);
    const side = purpose === 'RIDER_SIGN_UP' ? 'RIDER' : purpose === 'CUSTOMER_SIGN_UP' ? 'CUSTOMER' : sideOf(input.role);
    if (!emailReady()) throw new ServiceUnavailableException('Email codes are not enabled');
    await emailAllowance(this.db, ip);
    const code = numberCode(), id = ticket(), now = new Date(), expiresAt = new Date(now.getTime() + 10 * minute);
    await this.db.emailChallenge.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 7 * 24 * 60 * minute) } } });
    await this.identity.transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${'email:' + email}, 0))`;
      const recent = await tx.emailChallenge.findMany({ where: { email, createdAt: { gt: new Date(now.getTime() - 60 * minute) } }, select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 5 });
      if (recent.length >= 5 || (recent[0] && now.getTime() - recent[0].createdAt.getTime() < minute)) throw new HttpException('Wait before asking for another code', 429);
      await tx.emailChallenge.updateMany({ where: { email, purpose, consumedAt: null }, data: { consumedAt: now } });
      await tx.emailChallenge.create({ data: { id, purpose, email, codeHash: codeHash(id, code), expiresAt, createdAt: now } });
    });
    // Only the account of the same kind: a Rider's address may still make a customer account, and the reverse.
    const known = await this.db.user.findFirst({ where: { email, ...(side ? sameSide(side) : {}), ...(purpose === 'RECOVER' ? recoverable : {}) }, select: { isActive: true, role: true } });
    // Sent after the answer, so how long it takes does not tell whether the address has an account.
    void this.deliver(purpose, email, code, known).catch(error => this.logger.warn({ event: 'email.code.failed', code: (error as { code?: string })?.code ?? 'unknown' }));
    return { challengeId: id, expiresAt, resendAt: new Date(now.getTime() + minute) };
  }
  private async deliver(purpose: Purpose, to: string, code: string, known: { isActive: boolean; role: string } | null) {
    const warning = 'ماتقولش الكود لحد، وطيارك عمره ما هيطلبه منك. لو مش انت اللي طلبته، سيب الرسالة.';
    if (purpose !== 'RECOVER' && known) return sendEmail({ to, subject: 'الإيميل ده عليه حساب في طيارك', text: `حد طلب يعمل حساب جديد بالإيميل ده، وهو عليه حساب بالفعل.\nلو انت، سجّل دخولك برقم موبايلك أو اختار «نسيت كلمة المرور».` });
    // Nobody is told of an account that is not there; the person at a wrong address simply gets nothing.
    if (purpose === 'RECOVER' && !(known?.isActive && ['RIDER', 'CUSTOMER'].includes(known.role))) return;
    return sendEmail({ to, subject: `كود طيارك: ${code}`, text: `${purpose === 'RECOVER' ? 'كود تغيير كلمة المرور' : purpose === 'RIDER_SIGN_UP' ? 'كود إنشاء حساب المندوب' : 'كود إنشاء حسابك في طيارك'}: ${code}\nالكود صالح 10 دقايق.\n\n${warning}` });
  }

  async verify(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['challengeId', 'code']), id = text(input.challengeId, 'challengeId', 64), code = text(input.code, 'code', 12);
    const value = ticket(), expiresAt = new Date(Date.now() + 20 * minute);
    // A wrong guess must stay counted, so it is committed rather than thrown inside the transaction.
    const ok = await this.identity.transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "EmailChallenge" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.emailChallenge.findFirst({ where: { id, verifiedAt: null, consumedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: maxAttempts } } });
      if (!row) return false;
      const match = sameHash(row.codeHash, codeHash(id, code));
      await tx.emailChallenge.update({ where: { id }, data: match ? { verifiedAt: new Date(), ticketHash: hashToken(value), expiresAt } : { attempts: { increment: 1 } } });
      return match;
    });
    if (!ok) throw new BadRequestException('Invalid or expired code');
    return { ticket: value, expiresAt };
  }
  private async useTicket(tx: Db, raw: unknown, purpose: Purpose) {
    if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(raw)) throw invalidTicket();
    const row = await tx.emailChallenge.findFirst({ where: { ticketHash: hashToken(raw), purpose, verifiedAt: { not: null }, consumedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, email: true } });
    if (!row || (await tx.emailChallenge.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } })).count !== 1) throw invalidTicket();
    return row.email;
  }

  /** Where a new Rider may work and with what: only what staff have set up, so an accepted Rider can really start. */
  async riderOptions() {
    const rows = await this.db.region.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, vehiclePolicies: { orderBy: { vehicleType: 'asc' }, select: { vehicleType: true } } } });
    return { enabled: emailReady(), regions: rows.filter(row => row.vehiclePolicies.length).map(({ vehiclePolicies, ...row }) => ({ ...row, vehicles: vehiclePolicies.map(policy => policy.vehicleType) })) };
  }

  async riderSignUp(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['ticket', 'displayName', 'phone', 'regionId', 'vehicleType', 'password']);
    const displayName = text(input.displayName, 'displayName', 80), phone = joinPhone(input.phone), regionId = text(input.regionId, 'regionId', 64), vehicleType = input.vehicleType as VehicleType;
    if (!Object.values(VehicleType).includes(vehicleType)) throw new BadRequestException('Invalid vehicle');
    const secret = longEnough(newPassword(input.password, phone), 'RIDER'), passwordHash = await hashPassword(secret);
    try {
      return await this.identity.transaction(async tx => {
        const email = await this.useTicket(tx, input.ticket, 'RIDER_SIGN_UP');
        const region = await tx.region.findFirst({ where: { id: regionId, isActive: true }, select: { vehiclePolicies: { where: { vehicleType }, select: { id: true } } } });
        if (!region) throw new NotFoundException();
        if (!region.vehiclePolicies.length) throw new BadRequestException('This vehicle does not work in this region');
        const user = await tx.user.create({ data: { phone, email, displayName, role: 'RIDER', passwordHash, passwordSetAt: new Date(), regions: { create: { regionId } }, rider: { create: { regionId, vehicleType, status: 'INACTIVE' } } }, select: { id: true, role: true } });
        await tx.joinRequest.create({ data: { kind: 'RIDER', regionId, name: displayName, phone, email, detail: vehicleType, userId: user.id } });
        await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'RIDER_SIGNED_UP', entityKind: 'User', entityId: user.id } });
        return this.identity.openSession(tx, user, false, 'AUTH_LOGIN');
      });
    } catch (error) { throw taken(error); }
  }

  /** A customer's account works at once. Every other role is still made or accepted by staff. */
  async customerSignUp(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['ticket', 'displayName', 'phone', 'password', 'referralCode']), displayName = text(input.displayName, 'displayName', 80), phone = joinPhone(input.phone);
    // An optional friend's code (F10.8), as the old phone sign-up took it. A wrong code refuses the whole sign-up, so
    // the ticket stays usable.
    const referralCode = input.referralCode === undefined || input.referralCode === null || input.referralCode === '' ? null : input.referralCode;
    if (referralCode !== null && (typeof referralCode !== 'string' || referralCode.length > 40)) throw new BadRequestException('Invalid referral code');
    const secret = longEnough(newPassword(input.password, phone), 'CUSTOMER'), passwordHash = await hashPassword(secret);
    try {
      return await this.identity.transaction(async tx => {
        const email = await this.useTicket(tx, input.ticket, 'CUSTOMER_SIGN_UP');
        const user = await tx.user.create({ data: { phone, email, displayName, role: 'CUSTOMER', passwordHash, passwordSetAt: new Date() }, select: { id: true, role: true } });
        if (referralCode !== null) await attachReferral(tx, user.id, referralCode, 'SIGN_UP');
        return this.identity.openSession(tx, user, false, 'CUSTOMER_SIGNED_UP');
      });
    } catch (error) { throw taken(error); }
  }

  async recover(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['ticket', 'password', 'role']), side = sideOf(input.role), secret = newPassword(input.password), passwordHash = await hashPassword(secret);
    await this.identity.transaction(async tx => {
      const email = await this.useTicket(tx, input.ticket, 'RECOVER');
      const found = await tx.user.findMany({ where: { email, ...recoverable, ...(side ? sameSide(side) : {}) }, select: { id: true, role: true, phone: true }, take: 2 });
      // Two accounts and an app that did not say which: refused, and the ticket is used up like any refusal here.
      if (found.length !== 1) throw new ConflictException('This account cannot be recovered by email');
      const [user] = found;
      notPhone(secret, user.phone); longEnough(secret, user.role);
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, passwordSetAt: new Date(), version: { increment: 1 } } });
      await tx.authSession.deleteMany({ where: { userId: user.id } });
      await tx.identityChallenge.updateMany({ where: { userId: user.id, consumedAt: null }, data: { consumedAt: new Date() } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PASSWORD_RECOVERED', entityKind: 'User', entityId: user.id } });
      await phoneGuessesDaily.forget(tx, user.phone);
    });
  }
}

const address = (req: AuthRequest) => req.ip ?? 'unknown';
@Controller('api/auth')
class EmailAccountController {
  constructor(private readonly accounts: EmailAccounts) {}
  @Public() @Post('rider/sign-up/code') @HttpCode(200) @Header('Cache-Control', 'no-store') signUpCode(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.sendCode('RIDER_SIGN_UP', b, address(r)); }
  @Public() @Get('rider/sign-up/options') @Header('Cache-Control', 'no-store') options() { return this.accounts.riderOptions(); }
  @Public() @Post('customer/sign-up/code') @HttpCode(200) @Header('Cache-Control', 'no-store') customerCode(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.sendCode('CUSTOMER_SIGN_UP', b, address(r)); }
  @Public() @Post('customer/sign-up') @Header('Cache-Control', 'no-store') customerSignUp(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.customerSignUp(b, address(r)); }
  @Public() @Post('email/recovery/code') @HttpCode(200) @Header('Cache-Control', 'no-store') recoveryCode(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.sendCode('RECOVER', b, address(r)); }
  @Public() @Post('email/verify') @HttpCode(200) @Header('Cache-Control', 'no-store') verify(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.verify(b, address(r)); }
  @Public() @Post('rider/sign-up') @Header('Cache-Control', 'no-store') signUp(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.riderSignUp(b, address(r)); }
  @Public() @Post('email/recovery') @HttpCode(204) recover(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.recover(b, address(r)); }
}
@Module({ controllers: [EmailAccountController], providers: [EmailAccounts] })
export class EmailAccountModule {}
