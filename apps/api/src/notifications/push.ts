import { anythingNoticeTitles } from '../anything/anything-notices';
import { BadRequestException, Body, Controller, Delete, Header, Injectable, Logger, Module, Post, Req } from '@nestjs/common';
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { object, text } from '../validation';
import { liveOrderNoticeTitles, orderNoticeTitles, OrderNoticeKind } from '../commerce/order-notices';
import { liveDispatchNoticeTitles } from '../logistics/dispatch-notices';
import { pushProblems } from './push-config';
export { pushProblems } from './push-config';

/**
 * Push notifications for real orders (owner decision D9). The in-app notices (ChatNotice) stay the source of truth;
 * this only tells a closed app that one is waiting.
 *
 * - PUSH_PROVIDER: unset or `disabled` (default) sends nothing; `fcm` sends through Firebase Cloud Messaging HTTP v1 with
 *   FCM_PROJECT_ID and the service-account key file FCM_CREDENTIALS_FILE (a secret file on the server, never in Git);
 *   `fake` records messages in memory and is allowed only in tests.
 * - A push carries the notice title, the order id and the notice kind; a chat push also says which side wrote and which
 *   conversation it opens. Never a message text, a name, an amount or a position.
 * - Chat pushes go to the app's high-importance Android channel, so they sound and drop down over other apps. A message
 *   the person already read in the app is not pushed.
 * - Only real-order notices are pushed, each once, within 15 minutes of being written. The leader-locked worker sends
 *   them (dispatch.ts leaderTick), so several API instances never send twice.
 */
type Db = Prisma.TransactionClient | PrismaService;
export type PushMessage = { token: string; title: string; data: ({ orderId: string } | { anythingOrderId: string }) & { kind: string; noticeId: string; channel?: string } };
export interface PushSender { send(message: PushMessage): Promise<'SENT' | 'UNREGISTERED'>; }

export const fakePushOutbox: PushMessage[] = [];
class FakeSender implements PushSender { async send(message: PushMessage) { fakePushOutbox.push(message); return message.token.startsWith('unregistered') ? 'UNREGISTERED' as const : 'SENT' as const; } }

/** FCM HTTP v1 with an OAuth token from the service account (RS256 JWT), no SDK. */
class FcmSender implements PushSender {
  private access?: { token: string; until: number };
  constructor(private readonly project: string, private readonly credentials: { client_email: string; private_key: string; token_uri?: string }, private readonly origin = 'https://fcm.googleapis.com') {}
  private async token() {
    if (this.access && this.access.until > Date.now() + 60_000) return this.access.token;
    const now = Math.floor(Date.now() / 1000), uri = this.credentials.token_uri ?? 'https://oauth2.googleapis.com/token';
    const part = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: this.credentials.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: uri, iat: now, exp: now + 3600 })}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(this.credentials.private_key).toString('base64url');
    const res = await fetch(uri, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`FCM token request failed with ${res.status}`);
    const body = await res.json() as { access_token: string; expires_in: number };
    this.access = { token: body.access_token, until: Date.now() + body.expires_in * 1000 };
    return body.access_token;
  }
  async send(message: PushMessage) {
    const res = await fetch(`${this.origin}/v1/projects/${encodeURIComponent(this.project)}/messages:send`, { method: 'POST', headers: { authorization: `Bearer ${await this.token()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token: message.token, notification: { title: message.title }, data: message.data, android: { priority: 'high', notification: { channel_id: pushChannel(message.data.kind), tag: pushTag(message.data), sound: 'default' } } } }), signal: AbortSignal.timeout(10_000) });
    if (res.status === 404 || res.status === 400 && /UNREGISTERED|INVALID_ARGUMENT/.test(await res.text())) return 'UNREGISTERED' as const;
    if (!res.ok) throw new Error(`FCM send failed with ${res.status}`);
    return 'SENT' as const;
  }
}

let cached: { key: string; sender: PushSender | null } | undefined;
export function pushSender(env: Record<string, string | undefined> = process.env): PushSender | null {
  const key = [env.PUSH_PROVIDER, env.FCM_PROJECT_ID, env.FCM_CREDENTIALS_FILE, env.FCM_TEST_ORIGIN, env.NODE_ENV].join('|');
  if (cached?.key === key) return cached.sender;
  const provider = env.PUSH_PROVIDER?.trim() ?? '';
  let sender: PushSender | null = null;
  if (provider === 'fake' && env.NODE_ENV === 'test') sender = new FakeSender();
  else if (provider === 'fcm' && !pushProblems(env).length) sender = new FcmSender(env.FCM_PROJECT_ID!.trim(), JSON.parse(readFileSync(env.FCM_CREDENTIALS_FILE!, 'utf8')), env.NODE_ENV === 'test' && env.FCM_TEST_ORIGIN ? env.FCM_TEST_ORIGIN : undefined);
  cached = { key, sender };
  return sender;
}

const titleOf = (kind: string) => kind === 'CHAT_MESSAGE' ? 'عندك رسالة جديدة في طلب' : liveOrderNoticeTitles[kind as OrderNoticeKind] ?? orderNoticeTitles[kind as OrderNoticeKind] ?? liveDispatchNoticeTitles[kind as keyof typeof liveDispatchNoticeTitles] ?? 'في تحديث على طلبك';
/** Who wrote, by role only. The text and the person's name stay inside the app. */
const chatTitles: Partial<Record<string, string>> = { CUSTOMER: 'رسالة جديدة من العميل', RIDER: 'رسالة جديدة من المندوب', MERCHANT: 'رسالة جديدة من المحل', SUPPORT: 'رسالة جديدة من دعم طيارك', ADMIN: 'رسالة جديدة من دعم طيارك', SUPER_ADMIN: 'رسالة جديدة من دعم طيارك' };
/** The Android channels the apps create at start (MainActivity.kt). An older build without them uses Android's default one. */
export const pushChannel = (kind: string) => kind === 'CHAT_MESSAGE' || kind === 'ANYTHING_CHAT_MESSAGE' ? 'tayarak_chat' : 'tayarak_orders';
/** New messages of one conversation replace each other on the phone instead of piling up. */
export const pushTag = (data: PushMessage['data']) => pushChannel(data.kind) === 'tayarak_chat' ? `chat-${'orderId' in data ? data.orderId : data.anythingOrderId}-${data.channel ?? ''}` : data.noticeId;
const logger = new Logger('Push');

/** Sends the waiting real-order notices once. Returns how many pushes went out. Never throws. */
export async function sendPendingPushes(db: PrismaService, sender = pushSender()): Promise<number> {
  if (!sender) return 0;
  let sent = 0;
  try {
    const since = new Date(Date.now() - 15 * 60_000);
    const rows = await db.chatNotice.findMany({ where: { pushedAt: null, createdAt: { gt: since }, order: { isSandbox: false } }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, orderId: true, kind: true, recipientId: true, channel: true, messageId: true } });
    for (const row of rows) {
      const chat = row.kind === 'CHAT_MESSAGE' ? await db.chatMessage.findUnique({ where: { id: row.messageId }, select: { sequence: true, senderRole: true } }) : null;
      // Read on the screen before the push went out: nothing to tell.
      if (chat && await db.chatRead.count({ where: { orderId: row.orderId, channel: row.channel, actorId: row.recipientId, lastSequence: { gte: chat.sequence } } })) {
        await db.chatNotice.updateMany({ where: { id: row.id, pushedAt: null }, data: { pushedAt: new Date() } });
        continue;
      }
      const devices = await db.deviceToken.findMany({ where: { userId: row.recipientId, user: { isActive: true } }, select: { id: true, token: true } });
      let failed = false;
      for (const d of devices) {
        try {
          const result = await sender.send({ token: d.token, title: (chat && chatTitles[chat.senderRole]) ?? titleOf(row.kind), data: { orderId: row.orderId, kind: row.kind, noticeId: row.id, ...(chat ? { channel: row.channel } : {}) } });
          if (result === 'UNREGISTERED') await db.deviceToken.deleteMany({ where: { id: d.id } }); else sent++;
        } catch (error) { failed = true; logger.warn({ event: 'push.send.failed', message: error instanceof Error ? error.message : 'unknown' }); }
      }
      // A failure is retried in the next round until the notice is 15 minutes old; the in-app notice stays either way.
      if (!failed) await db.chatNotice.updateMany({ where: { id: row.id, pushedAt: null }, data: { pushedAt: new Date() } });
    }
    // Order-anything notices (src/anything/anything-orders.ts), the same way: in-app list stays, push tried for 15 minutes.
    const anything = await db.anythingOrderNotice.findMany({ where: { pushedAt: null, createdAt: { gt: since } }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, anythingOrderId: true, kind: true, recipientId: true } });
    for (const row of anything) {
      const devices = await db.deviceToken.findMany({ where: { userId: row.recipientId, user: { isActive: true } }, select: { id: true, token: true } });
      let failed = false;
      for (const d of devices) {
        try {
          const result = await sender.send({ token: d.token, title: anythingNoticeTitles[row.kind] ?? 'في تحديث على طلبك', data: { anythingOrderId: row.anythingOrderId, kind: row.kind, noticeId: row.id } });
          if (result === 'UNREGISTERED') await db.deviceToken.deleteMany({ where: { id: d.id } }); else sent++;
        } catch (error) { failed = true; logger.warn({ event: 'push.send.failed', message: error instanceof Error ? error.message : 'unknown' }); }
      }
      if (!failed) await db.anythingOrderNotice.updateMany({ where: { id: row.id, pushedAt: null }, data: { pushedAt: new Date() } });
    }
    await db.deviceToken.deleteMany({ where: { lastSeenAt: { lt: new Date(Date.now() - 90 * 86_400_000) } } });
  } catch (error) { logger.warn({ event: 'push.round.failed', message: error instanceof Error ? error.message : 'unknown' }); }
  return sent;
}

const perUser = new AttemptLimit('push:devices', 30, 'Too many device updates; try again later', 429, 3600);

@Injectable()
export class DeviceService {
  constructor(private readonly db: PrismaService) {}
  /** The app registers its push token after sign-in and at each start. A token moves to whoever signed in last. */
  async register(user: Principal, body: unknown) {
    const input = object(body, ['token', 'platform', 'appVersion']), token = text(input.token, 'token', 4096);
    if (token.length < 20 || /\s/.test(token)) throw new BadRequestException('Invalid token');
    if (input.platform !== 'ANDROID') throw new BadRequestException('Only Android is supported');
    const appVersion = input.appVersion === undefined || input.appVersion === null ? null : text(input.appVersion, 'appVersion', 40);
    await perUser.hit(this.db, user.id);
    return this.db.$transaction(async tx => {
      await tx.deviceToken.upsert({ where: { token }, create: { userId: user.id, token, platform: 'ANDROID', appVersion }, update: { userId: user.id, appVersion, lastSeenAt: new Date() } });
      // At most five phones per person: the oldest drops out.
      const extra = await tx.deviceToken.findMany({ where: { userId: user.id }, orderBy: { lastSeenAt: 'desc' }, skip: 5, select: { id: true } });
      if (extra.length) await tx.deviceToken.deleteMany({ where: { id: { in: extra.map(d => d.id) } } });
      return { registered: true, provider: pushSender() ? 'ON' : 'OFF' };
    });
  }
  /** Sign-out: this phone stops receiving this person's pushes. */
  async remove(user: Principal, body: unknown) {
    const token = text(object(body, ['token']).token, 'token', 4096);
    await this.db.deviceToken.deleteMany({ where: { token, userId: user.id } });
    return { removed: true };
  }
}

@Controller('api/devices')
class DeviceController {
  constructor(private readonly devices: DeviceService) {}
  @Post() @Header('Cache-Control', 'no-store') register(@Req() r: AuthRequest, @Body() b: unknown) { return this.devices.register(r.principal, b); }
  @Delete() @Header('Cache-Control', 'no-store') remove(@Req() r: AuthRequest, @Body() b: unknown) { return this.devices.remove(r.principal, b); }
}

@Module({ controllers: [DeviceController], providers: [DeviceService] })
export class DeviceModule {}
