import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpCode, ForbiddenException, HttpException, Injectable, Logger, Module, NotFoundException, Post, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, UserRole, VehicleType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { joinPhone } from '../management/join-requests';
import { requestOrigin } from '../request-context';
import { boolean, object, text } from '../validation';
import { emailAllowance, emailReady, passwordChanged, sendEmail } from './email';
import { googleIdentity } from './google';
import { googleClientId, googleReady } from './google-config';
import { AttemptLimit, AuthRequest, endSessions, forgetGuesses, IdentityService, onSide, Public, Side, sideOf, staysSignedIn } from './identity';
import { randomBytes } from 'node:crypto';
import { accountsAt, emailAddress, gmailBox, mailboxKey } from './mailbox';
import { hashPassword, hashToken } from './password';
import { longEnough, newPassword, notPhone } from './password-policy';
import { codeHash, sameHash, numberCode, ticket } from './secrets';
import { attachReferral } from '../referrals/engine';

/**
 * Accounts by email code (docs/production/RIDER_SIGN_UP.md, CUSTOMER_SIGN_UP.md): a Rider or a customer makes their own
 * account, and either of them with an email sets a new password.
 *
 * - Google may prove the mailbox instead of a code (docs/production/GOOGLE_SIGN_IN.md); the last step is the same one.
 * - The code proves the mailbox, not the phone. So the new Rider gets no offers until staff of the region, who call the
 *   phone, accept the request on the join page (management/join-requests.ts). A customer may order at once (owner
 *   decision, 14 December 2026): no first-order limit, and the phone stays unproved until SMS codes exist.
 * - Asking for a code answers the same whether or not the address has an account; only the mailbox learns which.
 */
type Db = Prisma.TransactionClient;
type Purpose = 'RIDER_SIGN_UP' | 'CUSTOMER_SIGN_UP' | 'RECOVER';
/** What the mail says. Only CODE and GOOGLE_CODE carry the code. */
type Mail = 'CODE' | 'GOOGLE_CODE' | 'TAKEN' | 'NOT_FROM_HERE' | 'ONLY_CUSTOMER' | 'ONLY_RIDER' | 'NOTHING';
const minute = 60_000, maxAttempts = 5;
const taken = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' ? new ConflictException('This phone or email already has an account') : error;
/** A Rider signs up without a code, so nothing but these slows a machine that makes accounts. Phones on one network share an address. */
const signUpsHere = new AttemptLimit('rider-sign-up:address', 20, 'Too many new accounts from here; try again later', 429, 3600);
const signUpsOfPhone = new AttemptLimit('rider-sign-up:phone', 10, 'This number has tried enough today', 429, 86_400);
const invalidTicket = () => new BadRequestException('This step expired; start again');
/**
 * The accounts an email code may recover: customers and Riders, never staff or shops. One email may hold one of each
 * (owner, 15 December 2026); `side` keeps to the one the app is for. The role is named in one place on purpose: as two
 * filters spread one over the other, the wider one won, so the Rider app sent a code to an address that only had a
 * customer account and refused it at the last step (23 December 2026).
 */
const recoverable = (side: Side | null) => ({ isActive: true, role: side ?? { in: ['RIDER', 'CUSTOMER'] } }) satisfies Prisma.UserWhereInput;
/** An account made with Google alone: nobody knows this password; «نسيت كلمة المرور» sets a real one. */
const noPassword = () => hashPassword(randomBytes(48).toString('hex'));
const signUp = (role: Side): Purpose => role === 'RIDER' ? 'RIDER_SIGN_UP' : 'CUSTOMER_SIGN_UP';

@Injectable()
export class EmailAccounts {
  private readonly attempts = new AttemptLimit('account', 20, 'Too many attempts');
  private readonly logger = new Logger('EmailAccounts');
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService) {}

  async sendCode(purpose: Purpose, body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['email', 'role']);
    return this.challenge(purpose, emailAddress(input.email), purpose === 'RIDER_SIGN_UP' ? 'RIDER' : purpose === 'CUSTOMER_SIGN_UP' ? 'CUSTOMER' : sideOf(input.role), ip);
  }
  /** `googleSub`: the Google account that named this address but cannot vouch for it; the code decides. */
  private async challenge(purpose: Purpose, email: string, side: Side | null, ip: string, googleSub: string | null = null) {
    if (!emailReady()) throw new ServiceUnavailableException('Email codes are not enabled');
    await emailAllowance(this.db, ip);
    const code = numberCode(), id = ticket(), now = new Date(), expiresAt = new Date(now.getTime() + 10 * minute);
    await this.db.emailChallenge.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 7 * 24 * 60 * minute) } } });
    await this.identity.transaction(async tx => {
      // Every spelling of one Gmail mailbox (its dots) shares the wait, the hourly limit and the one code that is good.
      // An address with +something is one of its own here, as it is for the accounts: some people keep several that way.
      const box = gmailBox(email);
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${'email:' + mailboxKey(email)}, 0))`;
      const spelled = box ? await tx.$queryRaw<{ email: string }[]>`SELECT DISTINCT "email" FROM "EmailChallenge" WHERE "createdAt" > ${new Date(now.getTime() - 60 * minute)} AND "email" ~ '@(gmail|googlemail)[.]com$' AND replace(split_part("email", '@', 1), '.', '') = ${box}` : [];
      const mailbox = { in: [...new Set([email, ...spelled.map(row => row.email)])] };
      // Only the rows that sent a mail: a ticket Google gave at once is verified in the moment it is made.
      const recent = await tx.emailChallenge.findMany({ where: { email: mailbox, createdAt: { gt: new Date(now.getTime() - 60 * minute) }, OR: [{ verifiedAt: null }, { verifiedAt: { gt: tx.emailChallenge.fields.createdAt } }] }, select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 5 });
      if (recent.length >= 5) throw new HttpException('Too many codes this hour; try again later', 429);
      if (recent[0] && now.getTime() - recent[0].createdAt.getTime() < minute) throw new HttpException('Wait before asking for another code', 429);
      await tx.emailChallenge.updateMany({ where: { email: mailbox, purpose, consumedAt: null }, data: { consumedAt: now } });
      await tx.emailChallenge.create({ data: { id, purpose, email, googleSub, codeHash: codeHash(id, code), expiresAt, createdAt: now } });
    });
    // Only the account of the same kind: a Rider's address may still make a customer account, and the reverse.
    const recovering = purpose === 'RECOVER', here = side ? onSide(side) : {};
    // All three every time, so how long the answer takes does not tell which of them found something.
    const [[known], [any], [other]] = await Promise.all([accountsAt(this.db, email, recovering ? recoverable(side) : here), accountsAt(this.db, email, here), accountsAt(this.db, email, recoverable(side === 'RIDER' ? 'CUSTOMER' : 'RIDER'))]);
    const mail: Mail = !recovering ? (!known ? 'CODE' : googleSub && known.isActive && known.role === side ? 'GOOGLE_CODE' : 'TAKEN') : known ? 'CODE'
      // The person has an account, but a code would only fail at the last step: closed or a shop's, or in the other app.
      : !side ? 'NOTHING' : any ? 'NOT_FROM_HERE' : !other ? 'NOTHING' : side === 'RIDER' ? 'ONLY_CUSTOMER' : 'ONLY_RIDER';
    // Sent after the answer, so how long it takes does not tell whether the address has an account.
    void this.deliver(mail, purpose, email, code).catch(error => this.logger.warn({ event: 'email.code.failed', reason: (error as { code?: string })?.code ?? 'unknown' }));
    return { challengeId: id, expiresAt, resendAt: new Date(now.getTime() + minute) };
  }
  private async deliver(mail: Mail, purpose: Purpose, to: string, code: string) {
    const warning = 'ماتقولش الكود لحد، وطيارك عمره ما هيطلبه منك. لو مش انت اللي طلبته، سيب الرسالة.';
    switch (mail) {
      // Nobody is told of an account that is not there; the person at a wrong address simply gets nothing.
      case 'NOTHING': return;
      case 'TAKEN': return sendEmail({ to, subject: 'الإيميل ده عليه حساب في طيارك', text: `حد طلب يعمل حساب جديد بالإيميل ده، وهو عليه حساب بالفعل.\nلو انت، سجّل دخولك برقم موبايلك أو اختار «نسيت كلمة المرور».` });
      case 'NOT_FROM_HERE': return sendEmail({ to, subject: 'حسابك في طيارك', text: `حد طلب يغيّر كلمة المرور للحساب اللي على الإيميل ده، بس الحساب ده مينفعش يترجع من التطبيق.\nلو انت، كلّم إدارة طيارك.\n\n${warning}` });
      case 'ONLY_CUSTOMER': return sendEmail({ to, subject: 'حسابك في طيارك حساب عميل', text: `حد طلب يغيّر كلمة المرور من تطبيق المندوب، والإيميل ده عليه حساب عميل بس.\nلو عايز تغيّر كلمة مرور حساب العميل، اطلبها من تطبيق طيارك (العميل).\nلو عايز تشتغل مندوب، اختار «حساب مندوب جديد» في تطبيق المندوب. ينفع بنفس الإيميل ونفس الرقم.\n\n${warning}` });
      case 'ONLY_RIDER': return sendEmail({ to, subject: 'حسابك في طيارك حساب مندوب', text: `حد طلب يغيّر كلمة المرور من تطبيق العميل، والإيميل ده عليه حساب مندوب بس.\nلو عايز تغيّر كلمة مرور حساب المندوب، اطلبها من تطبيق المندوب.\nلو عايز تطلب كعميل، اختار «حساب جديد» في تطبيق العميل. ينفع بنفس الإيميل ونفس الرقم.\n\n${warning}` });
      default: return sendEmail({ to, subject: `كود طيارك: ${code}`, text: `${mail === 'GOOGLE_CODE' ? 'كود الدخول بحساب جوجل' : purpose === 'RECOVER' ? 'كود تغيير كلمة المرور' : purpose === 'RIDER_SIGN_UP' ? 'كود إنشاء حساب المندوب' : 'كود إنشاء حسابك في طيارك'}: ${code}\nالكود صالح 10 دقايق.\n\n${warning}` });
    }
  }
  /** The same rule as the phone codes (AccountService.verifyCode): until its ticket is used, a right code may be checked again. */
  async verify(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['challengeId', 'code']), id = text(input.challengeId, 'challengeId', 64), code = text(input.code, 'code', 12);
    const value = ticket(), now = new Date();
    // A wrong guess must stay counted, so it is committed rather than thrown inside the transaction.
    const expiresAt = await this.identity.transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "EmailChallenge" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.emailChallenge.findFirst({ where: { id, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: maxAttempts } } });
      if (!row) return null;
      if (!sameHash(row.codeHash, codeHash(id, code))) { await tx.emailChallenge.update({ where: { id }, data: { attempts: { increment: 1 } } }); return null; }
      const until = row.verifiedAt ? row.expiresAt : new Date(now.getTime() + 20 * minute);
      await tx.emailChallenge.update({ where: { id }, data: { verifiedAt: row.verifiedAt ?? now, ticketHash: hashToken(value), expiresAt: until } });
      return until;
    });
    if (!expiresAt) throw new BadRequestException('Invalid or expired code');
    return { ticket: value, expiresAt };
  }
  private async useTicket(tx: Db, raw: unknown, purpose: Purpose) {
    if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(raw)) throw invalidTicket();
    const row = await tx.emailChallenge.findFirst({ where: { ticketHash: hashToken(raw), purpose, verifiedAt: { not: null }, consumedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, email: true, googleSub: true } });
    if (!row || (await tx.emailChallenge.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } })).count !== 1) throw invalidTicket();
    return { email: row.email, googleSub: row.googleSub };
  }

  /** The password typed at sign-up, or none: only a ticket that Google proved may do without one. */
  private async firstPassword(raw: unknown, phone: string, role: 'RIDER' | 'CUSTOMER') {
    if (raw === undefined) return { passwordHash: await noPassword(), passwordSetAt: null };
    return { passwordHash: await hashPassword(longEnough(newPassword(raw, phone), role)), passwordSetAt: new Date() };
  }
  private async newAccount(tx: Db, raw: unknown, purpose: Purpose, chosen: { passwordHash: string; passwordSetAt: Date | null }) {
    const { email, googleSub } = await this.useTicket(tx, raw, purpose);
    if (!googleSub && !chosen.passwordSetAt) throw new BadRequestException('Choose a password');
    return { email, googleSub, ...chosen };
  }

  /** Where a new Rider may work and with what: only what staff have set up, so an accepted Rider can really start. */
  async riderOptions() {
    const rows = await this.db.region.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, vehiclePolicies: { orderBy: { vehicleType: 'asc' }, select: { vehicleType: true } } } });
    return { enabled: emailReady(), regions: rows.filter(row => row.vehiclePolicies.length).map(({ vehiclePolicies, ...row }) => ({ ...row, vehicles: vehiclePolicies.map(policy => policy.vehicleType) })) };
  }

  /**
   * One page and no code (owner, 1 January 2027): name, phone, area, vehicle, password and, if they like, an email. That
   * email is not proved, so it stays on the join request and never on the account: on the account it would keep its real
   * owner out, or let them into a stranger's account through Google. It moves there when an administrator, who checked it
   * on the call, accepts (management/join-requests.ts). A `ticket` still comes from Google and from older apps.
   */
  async riderSignUp(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['ticket', 'displayName', 'phone', 'regionId', 'vehicleType', 'password', 'keepSignedIn', 'email']), direct = input.ticket === undefined;
    const displayName = text(input.displayName, 'displayName', 80), phone = joinPhone(input.phone), regionId = text(input.regionId, 'regionId', 64), vehicleType = input.vehicleType as VehicleType, keepSignedIn = staysSignedIn(input.keepSignedIn);
    if (!Object.values(VehicleType).includes(vehicleType)) throw new BadRequestException('Invalid vehicle');
    if (!direct && input.email !== undefined) throw new BadRequestException('The ticket names the email');
    if (direct && input.password === undefined) throw new BadRequestException('Choose a password');
    const typed = input.email === undefined || input.email === null || input.email === '' ? null : emailAddress(input.email);
    if (direct) { await signUpsHere.hit(this.db, ip); await signUpsOfPhone.hit(this.db, phone); }
    const chosen = await this.firstPassword(input.password, phone, 'RIDER');
    try {
      return await this.identity.transaction(async tx => {
        const { email, ...account } = direct ? { email: null, googleSub: null, ...chosen } : await this.newAccount(tx, input.ticket, 'RIDER_SIGN_UP', chosen);
        const region = await tx.region.findFirst({ where: { id: regionId, isActive: true }, select: { vehiclePolicies: { where: { vehicleType }, select: { id: true } } } });
        if (!region) throw new NotFoundException();
        if (!region.vehiclePolicies.length) throw new BadRequestException('This vehicle does not work in this region');
        const user = await tx.user.create({ data: { phone, email, displayName, role: 'RIDER', ...account, regions: { create: { regionId } }, rider: { create: { regionId, vehicleType, status: 'INACTIVE' } } }, select: { id: true, role: true } });
        await tx.joinRequest.create({ data: { kind: 'RIDER', regionId, name: displayName, phone, email: email ?? typed, detail: vehicleType, userId: user.id } });
        await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'RIDER_SIGNED_UP', entityKind: 'User', entityId: user.id } });
        return this.identity.openSession(tx, user, false, 'AUTH_LOGIN', keepSignedIn);
      });
    } catch (error) { throw taken(error); }
  }

  /** A customer's account works at once. Every other role is still made or accepted by staff. */
  async customerSignUp(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['ticket', 'displayName', 'phone', 'password', 'referralCode', 'keepSignedIn']), displayName = text(input.displayName, 'displayName', 80), phone = joinPhone(input.phone), keepSignedIn = staysSignedIn(input.keepSignedIn);
    // An optional friend's code (F10.8), as the old phone sign-up took it. A wrong code refuses the whole sign-up, so
    // the ticket stays usable.
    const referralCode = input.referralCode === undefined || input.referralCode === null || input.referralCode === '' ? null : input.referralCode;
    if (referralCode !== null && (typeof referralCode !== 'string' || referralCode.length > 40)) throw new BadRequestException('Invalid referral code');
    const chosen = await this.firstPassword(input.password, phone, 'CUSTOMER');
    try {
      return await this.identity.transaction(async tx => {
        const { email, ...account } = await this.newAccount(tx, input.ticket, 'CUSTOMER_SIGN_UP', chosen);
        const user = await tx.user.create({ data: { phone, email, displayName, role: 'CUSTOMER', ...account }, select: { id: true, role: true } });
        if (referralCode !== null) await attachReferral(tx, user.id, referralCode, 'SIGN_UP');
        return this.identity.openSession(tx, user, false, 'CUSTOMER_SIGNED_UP', keepSignedIn);
      });
    } catch (error) { throw taken(error); }
  }

  /**
   * With `signIn: true` (the apps from 23 December 2026) the new password also opens a session, and the answer carries
   * the phone the account signs in with. The code already proved the person; before, they were sent back to type a
   * phone number nobody had ever checked, and a mistyped or forgotten one read as "wrong password" for ever.
   */
  async recover(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['ticket', 'password', 'role', 'signIn', 'keepSignedIn']), side = sideOf(input.role), signIn = input.signIn !== undefined && boolean(input.signIn, 'signIn'), keepSignedIn = staysSignedIn(input.keepSignedIn);
    const secret = newPassword(input.password), passwordHash = await hashPassword(secret);
    const { mailbox, user, session } = await this.identity.transaction(async tx => {
      const { email } = await this.useTicket(tx, input.ticket, 'RECOVER');
      const found = await accountsAt(tx, email, recoverable(side));
      // Two accounts and an app that did not say which: refused, and the ticket is used up like any refusal here.
      if (found.length !== 1) throw new ConflictException('This account cannot be recovered by email');
      const [user] = found;
      notPhone(secret, user.phone); longEnough(secret, user.role);
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, passwordSetAt: new Date(), version: { increment: 1 } } });
      await endSessions(tx, user.id);
      await tx.identityChallenge.updateMany({ where: { OR: [{ userId: user.id }, { forUserId: user.id }], consumedAt: null }, data: { consumedAt: new Date() } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PASSWORD_RECOVERED', entityKind: 'User', entityId: user.id } });
      await forgetGuesses(tx, { phone: user.phone, email });
      return { mailbox: email, user, session: signIn ? { ...await this.identity.openSession(tx, user, false, 'AUTH_LOGIN', keepSignedIn), phone: user.phone } : null };
    });
    // After the answer, like the codes. It goes to the address that received the code.
    void passwordChanged(mailbox, user.role === 'RIDER' ? 'RIDER' : 'CUSTOMER', user.phone);
    return session;
  }

  /** What the apps need before they show «كمّل بحساب Google»; the client ID is public. */
  googleOptions() { return googleReady() ? { enabled: true, clientId: googleClientId() } : { enabled: false, clientId: null }; }

  /**
   * Google's token instead of a phone and password, or of an email code.
   * - An account of this app that already uses this Google account: signed in.
   * - An account of this app with this email, when Google runs the mailbox: linked once, and signed in.
   * - No account: `next: SIGN_UP` with the same one-use ticket an email code gives, for the last sign-up step.
   * - An address Google does not run (a Google account on another company's mailbox): Google once saw it, but it may
   *   have changed hands, so `next: EMAIL_CODE`, whatever is on the address, and `googleCode` and `googleVerify` go on.
   * Only customers and Riders: a shop's or staff member's email is never opened or taken from here.
   */
  async google(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['idToken', 'role', 'keepSignedIn']), role = sideOf(input.role), keepSignedIn = staysSignedIn(input.keepSignedIn);
    if (!role) throw new BadRequestException('Invalid role');
    const person = await googleIdentity(input.idToken);
    try {
      return await this.identity.transaction(async tx => {
        const [linked] = await tx.user.findMany({ where: { googleSub: person.sub, ...onSide(role) }, select: { id: true, role: true, phone: true, isActive: true, googleSub: true }, take: 1 });
        if (linked) return this.openGoogle(tx, role, linked, person.sub, keepSignedIn);
        if (!person.email) throw new ConflictException('This Google account has no confirmed email');
        // Before anything is looked up: what is on an address they do not prove is not theirs to know.
        if (!person.ownsEmail) return { next: 'EMAIL_CODE' as const, email: person.email };
        const [user] = await accountsAt(tx, person.email, onSide(role));
        if (user) return this.openGoogle(tx, role, user, person.sub, keepSignedIn);
        const value = ticket(), id = ticket(), now = new Date(), expiresAt = new Date(now.getTime() + 20 * minute);
        await tx.emailChallenge.create({ data: { id, purpose: signUp(role), email: emailAddress(person.email), googleSub: person.sub, codeHash: codeHash(id, ticket()), ticketHash: hashToken(value), verifiedAt: now, createdAt: now, expiresAt } });
        return { next: 'SIGN_UP' as const, ticket: value, expiresAt, email: person.email, name: person.name };
      });
    } catch (error) { throw taken(error); }
  }
  /** Signs in to the account that this Google account opens, linking it the first time the mailbox proved it. */
  private async openGoogle(tx: Db, role: Side, user: { id: string; role: UserRole; isActive: boolean; googleSub: string | null }, sub: string, keepSignedIn: boolean) {
    if (user.role !== role) throw new ConflictException('This email belongs to a shop or staff account');
    if (!user.isActive) throw new ForbiddenException('This account is closed; contact support');
    // The mailbox is theirs, but another Google account already opens this one.
    if (user.googleSub && user.googleSub !== sub) throw new ConflictException('Another Google account opens this account');
    if (!user.googleSub) {
      await tx.user.update({ where: { id: user.id }, data: { googleSub: sub, version: { increment: 1 } } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'GOOGLE_LINKED', entityKind: 'User', entityId: user.id } });
    }
    return { next: 'SIGNED_IN' as const, ...await this.identity.openSession(tx, user, false, 'AUTH_LOGIN', keepSignedIn) };
  }

  /** After `EMAIL_CODE`: a code to the address Google named. It counts and waits like every other email code. */
  async googleCode(body: unknown, ip: string) {
    await this.attempts.hit(this.db, ip);
    const input = object(body, ['idToken', 'role']), role = sideOf(input.role);
    if (!role) throw new BadRequestException('Invalid role');
    const person = await googleIdentity(input.idToken);
    if (!person.email) throw new ConflictException('This Google account has no confirmed email');
    return this.challenge(signUp(role), emailAddress(person.email), role, ip, person.sub);
  }
  /** The code proved the mailbox, so the Google account opens what is on it: the same answers as `google`. */
  async googleVerify(body: unknown, ip: string) {
    const input = object(body, ['challengeId', 'code', 'keepSignedIn']), keepSignedIn = staysSignedIn(input.keepSignedIn);
    const proved = await this.verify({ challengeId: input.challengeId, code: input.code }, ip);
    try {
      return await this.identity.transaction(async tx => {
        const row = await tx.emailChallenge.findUniqueOrThrow({ where: { ticketHash: hashToken(proved.ticket) }, select: { email: true, googleSub: true, purpose: true } });
        if (!row.googleSub || row.purpose === 'RECOVER') throw invalidTicket();
        const role: Side = row.purpose === 'RIDER_SIGN_UP' ? 'RIDER' : 'CUSTOMER', [user] = await accountsAt(tx, row.email, onSide(role));
        if (!user) return { next: 'SIGN_UP' as const, ...proved, email: row.email, name: null };
        await this.useTicket(tx, proved.ticket, row.purpose as Purpose);
        return this.openGoogle(tx, role, user, row.googleSub, keepSignedIn);
      });
    } catch (error) { throw taken(error); }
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
  /** 204 for the apps before 23 December 2026, which expect no body; 200 with a session when `signIn` asked for one. */
  @Public() @Post('email/recovery') @Header('Cache-Control', 'no-store') async recover(@Body() b: unknown, @Req() r: AuthRequest, @Res({ passthrough: true }) res: { status(code: number): unknown }) {
    const session = await this.accounts.recover(b, address(r));
    res.status(session ? 200 : 204);
    return session ?? undefined;
  }
  @Public() @Get('google/options') @Header('Cache-Control', 'no-store') googleOptions() { return this.accounts.googleOptions(); }
  @Public() @Post('google') @HttpCode(200) @Header('Cache-Control', 'no-store') google(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.google(b, address(r)); }
  @Public() @Post('google/code') @HttpCode(200) @Header('Cache-Control', 'no-store') googleCode(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.googleCode(b, address(r)); }
  @Public() @Post('google/verify') @HttpCode(200) @Header('Cache-Control', 'no-store') googleVerify(@Body() b: unknown, @Req() r: AuthRequest) { return this.accounts.googleVerify(b, address(r)); }
}
@Module({ controllers: [EmailAccountController], providers: [EmailAccounts] })
export class EmailAccountModule {}
