import { ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AccountService } from '../identity/accounts';
import { emailReady, sendEmail } from '../identity/email';
import { AttemptLimit, IdentityService, Principal } from '../identity/identity';
import { hashPassword } from '../identity/password';
import { requestOrigin } from '../request-context';
import { emailFree } from '../identity/administration';
import { Tx } from './clinic-common';

export type SetupCode = { setupCode: string; expiresAt: Date };
/** What the screen gets: where the code went, or the code itself when there is no email to send it to. */
export type CodeAnswer = { emailed: true; expiresAt: Date } | ({ emailed: false } & SetupCode);

/**
 * Accounts of the people who work at a clinic. They sign in to the portal as MERCHANT accounts, like shops, and choose
 * their own password with a setup code; nobody who makes the account ever knows it.
 */
@Injectable()
export class ClinicPeople {
  private readonly codes = new AttemptLimit('clinic:code', 20, 'Too many codes; try again later', 429, 3600);
  private readonly logger = new Logger('Clinics');
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService, private readonly accounts: AccountService) {}

  /** A password that nobody knows; hashed before the transaction, because it is slow on purpose. */
  unknownPassword() { return hashPassword(randomBytes(48).toString('hex')); }
  async create(tx: Tx, actor: Principal, person: { phone: string; displayName: string; email: string | null; passwordHash: string }, reason: string) {
    if (person.email) await emailFree(tx, person.email);
    const row = await tx.user.create({ data: { phone: person.phone, displayName: person.displayName, role: 'MERCHANT', passwordHash: person.passwordHash, ...(person.email ? { email: person.email } : {}) }, select: { id: true } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'ACCOUNT_CREATED', entityKind: 'User', entityId: row.id, detailJson: { role: 'MERCHANT', reason } } });
    return row;
  }

  /** The doctor gives one of their own receptionists a code. `allowed` checks the clinic inside the same transaction. */
  async codeFor(actor: Principal, userId: string, allowed: (tx: Tx) => Promise<void>): Promise<CodeAnswer> {
    await this.codes.hit(this.db, actor.id);
    const { code, email } = await this.identity.transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId} FOR UPDATE`;
      await allowed(tx);
      const row = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, phone: true, email: true, isActive: true, role: true, _count: { select: { branches: true, clinicMemberships: true } } } });
      // Someone who also has a shop or a second clinic is Tayarak's to help: a code opens everything they have.
      if (row.role !== 'MERCHANT' || row._count.branches || row._count.clinicMemberships !== 1) throw new ForbiddenException('Tayarak gives this account its code');
      if (!row.isActive) throw new ConflictException('Enable the account first');
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'ACCOUNT_SETUP_CODE_ISSUED', entityKind: 'User', entityId: userId, detailJson: { reason: 'Clinic staff' } } });
      return { code: await this.accounts.issueSetupCode(tx, row), email: row.email };
    });
    return this.deliver(code, email);
  }
  /** By email when there is one and it works; otherwise the code goes back to the screen, to be handed over in person. */
  async deliver(code: SetupCode, email: string | null): Promise<CodeAnswer> {
    if (email && emailReady()) try {
      const portal = process.env.CLIENT_ORIGINS?.split(',')[0]?.trim();
      await sendEmail({ to: email, subject: 'فعّل حسابك في بوابة طيارك للعيادات',
        text: `اتعملك حساب في بوابة طيارك للعيادات.\nكود التفعيل: ${code.setupCode}\nالكود صالح 3 أيام.\n\n1. افتح البوابة${portal ? `: ${portal}/clinic` : ''}\n2. اختار «معايا كود تفعيل»\n3. اكتب رقم موبايلك والكود، واختار كلمة مرور 15 حرف أو أكتر.\n\nماتقولش الكود لحد. لو مش انت المقصود، سيب الرسالة.` });
      return { emailed: true, expiresAt: code.expiresAt };
    } catch (error) { this.logger.warn({ event: 'clinic.code.email.failed', reason: (error as { code?: string })?.code ?? 'unknown' }); }
    return { emailed: false, ...code };
  }
}
export const phoneTaken = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  ? new ConflictException(String(error.meta?.target ?? '').includes('email') ? 'This email is already on another account' : 'This phone already has an account') : error;
