import { CanActivate, Controller, ExecutionContext, Get, Header, Injectable, Module, Post, Req, Body, SetMetadata, UnauthorizedException, HttpCode, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { randomBytes } from 'node:crypto';
import { User, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { hashPassword, hashToken, verifyPassword } from './password';
import { object, password, phone } from '../validation';

const PUBLIC = 'tayarak:public';
export const Public = () => SetMetadata(PUBLIC, true);
export type Principal = Pick<User, 'id' | 'phone' | 'displayName' | 'role'>;
export interface AuthRequest {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  principal: Principal;
  sessionId: string;
}
export const principalSelect = { id: true, phone: true, displayName: true, role: true } as const;

@Injectable()
export class IdentityService {
  private readonly dummyHash = hashPassword(randomBytes(32).toString('hex'));
  private readonly attempts = new Map<string, { count: number; until: number }>();
  constructor(private readonly db: PrismaService) {}

  private limit(ip: string): void {
    const now = Date.now();
    for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
    const entry = this.attempts.get(ip) ?? { count: 0, until: now + 60_000 };
    if (this.attempts.size >= 10_000 && !this.attempts.has(ip)) throw new ServiceUnavailableException();
    this.attempts.set(ip, entry);
    if (++entry.count > 10) throw new HttpException('Too many login attempts', 429);
  }

  async login(body: unknown, ip: string) {
    this.limit(ip);
    const input = object(body, ['phone', 'password']);
    const number = phone(input.phone);
    const secret = password(input.password);
    const user = await this.db.user.findUnique({ where: { phone: number } });
    const valid = await verifyPassword(secret, user?.passwordHash ?? await this.dummyHash);
    if (!user || !valid || !user.isActive) throw new UnauthorizedException('Invalid credentials');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
    await this.db.$transaction(async tx => {
      // Recheck after the expensive password verification so a concurrent disable/reset wins.
      const current = await tx.user.findFirst({ where: { id: user.id, isActive: true, passwordHash: user.passwordHash } });
      if (!current) throw new UnauthorizedException('Invalid credentials');
      await tx.authSession.deleteMany({ where: { userId: user.id, expiresAt: { lte: new Date() } } });
      await tx.authSession.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt } });
      await tx.auditLog.create({ data: { actorId: user.id, action: 'AUTH_LOGIN', entityKind: 'User', entityId: user.id } });
    }, { isolationLevel: 'Serializable' });
    return { accessToken: token, tokenType: 'Bearer', expiresAt };
  }

  async authenticate(header: string | string[] | undefined) {
    if (typeof header !== 'string' || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw new UnauthorizedException();
    const session = await this.db.authSession.findUnique({ where: { tokenHash: hashToken(header.slice(7)) }, include: { user: { select: { ...principalSelect, isActive: true } } } });
    if (!session || session.expiresAt <= new Date() || !session.user.isActive) throw new UnauthorizedException();
    const { isActive: _, ...principal } = session.user;
    return { principal, sessionId: session.id };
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
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, [context.getHandler(), context.getClass()])) return true;
    const req = context.switchToHttp().getRequest<AuthRequest>();
    Object.assign(req, await this.identity.authenticate(req.headers.authorization));
    return true;
  }
}

@Controller('api/auth')
class IdentityController {
  constructor(private readonly identity: IdentityService) {}
  @Public() @Post('login') @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  login(@Body() body: unknown, @Req() req: AuthRequest) { return this.identity.login(body, req.ip ?? 'unknown'); }
  @Get('me') @Header('Cache-Control', 'no-store')
  me(@Req() req: AuthRequest) { return req.principal; }
  @Post('logout') @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  logout(@Req() req: AuthRequest) { return this.identity.logout(req); }
}

@Module({ controllers: [IdentityController], providers: [IdentityService, { provide: APP_GUARD, useClass: SessionGuard }] })
export class IdentityModule {}

export const isAdmin = (user: Principal): boolean => user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN;
