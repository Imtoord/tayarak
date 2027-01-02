import { anythingNoticeTitles } from '../anything/anything-notices';
import { clinicNoticePage, clinicNoticeTitles } from '../clinics/clinic-notices';
import { BadRequestException, Body, Controller, Delete, Get, Header, HttpCode, Injectable, Logger, Module, Post, Req } from '@nestjs/common';
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { object, text } from '../validation';
import { liveOrderNoticeTitles, orderNoticeTitles, OrderNoticeKind } from '../commerce/order-notices';
import { liveDispatchNoticeTitles } from '../logistics/dispatch-notices';
import { pushProblems } from './push-config';
import { leftAlone, Patience, webPushSender, webSubscription } from './web-push';
import { sendStaffAlerts } from '../management/inbox';
import { messageCategory, pharmacyChannel, pharmacyNoticeTitle } from '../chat/pharmacy-chat';
export { pushProblems } from './push-config';

/**
 * Push notifications for real orders (owner decision D9). The in-app notices (ChatNotice) stay the source of truth;
 * this only tells a closed app that one is waiting.
 *
 * - PUSH_PROVIDER: unset or `disabled` (default) sends nothing; `fcm` sends through Firebase Cloud Messaging HTTP v1 with
 *   FCM_PROJECT_ID and the service-account key file FCM_CREDENTIALS_FILE (a secret file on the server, never in Git);
 *   `fake` records messages in memory and is allowed only in tests.
 * - A browser (the shops' portal) is told through its own push service instead: web-push.ts, WEB_PUSH_PRIVATE_KEY.
 * - A push carries the notice title, the order id and the notice kind; a chat push also says which side wrote and which
 *   conversation it opens. Never a message text, a name, an amount or a position.
 * - Chat pushes go to the app's high-importance Android channel, so they sound and drop down over other apps. A message
 *   the person already read in the app is not pushed.
 * - Only real-order notices are pushed, each once, within 15 minutes of being written. A leader-locked round of the
 *   worker sends them (dispatch.ts pushTick), so several API instances never send twice.
 */
type Db = Prisma.TransactionClient | PrismaService;
export type PushMessage = { token: string; title: string; data: ({ orderId: string } | { anythingOrderId: string } | { pharmacyChatId: string } | { doctorBookingId: string }) & { kind: string; noticeId: string; channel?: string; url?: string } };
export interface PushSender { send(message: PushMessage): Promise<'SENT' | 'UNREGISTERED'>; }

export const fakePushOutbox: PushMessage[] = [];
class FakeSender implements PushSender { async send(message: PushMessage) { fakePushOutbox.push(message); return message.token.startsWith('unregistered') ? 'UNREGISTERED' as const : 'SENT' as const; } }

/** FCM HTTP v1 with an OAuth token from the service account (RS256 JWT), no SDK. */
class FcmSender implements PushSender {
  private access?: { token: string; until: number };
  private asking?: Promise<string>;
  private readonly patience = new Patience();
  constructor(private readonly project: string, private readonly credentials: { client_email: string; private_key: string; token_uri?: string }, private readonly origin = 'https://fcm.googleapis.com') {}
  private async token() {
    if (this.access && this.access.until > Date.now() + 60_000) return this.access.token;
    // Several pushes at once ask Google for one token, not one each.
    return this.asking ??= this.newToken().finally(() => { this.asking = undefined; });
  }
  private async newToken() {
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
  send(message: PushMessage) { return this.patience.send('fcm', message.token, () => this.post(message)); }
  private async post(message: PushMessage) {
    const res = await fetch(`${this.origin}/v1/projects/${encodeURIComponent(this.project)}/messages:send`, { method: 'POST', headers: { authorization: `Bearer ${await this.token()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token: message.token, notification: { title: message.title }, data: message.data, android: { priority: 'high', notification: { channel_id: pushChannel(message.data.kind), tag: pushTag(message.data), sound: 'default' } }, apns: pushApple(message.data) } }), signal: AbortSignal.timeout(10_000) });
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
export const pushChannel = (kind: string) => kind === 'CHAT_MESSAGE' || kind === 'ANYTHING_CHAT_MESSAGE' || kind === 'PHARMACY_CHAT_MESSAGE' ? 'tayarak_chat' : 'tayarak_orders';
/** New messages of one conversation replace each other on the phone instead of piling up. */
export const pushTag = (data: PushMessage['data']) => pushChannel(data.kind) === 'tayarak_chat' ? `chat-${'orderId' in data ? data.orderId : 'anythingOrderId' in data ? data.anythingOrderId : 'pharmacyChatId' in data ? data.pharmacyChatId : ''}-${data.channel ?? ''}` : data.noticeId;
/** The same for an iPhone (each phone reads only its own part): a sound, at once, and one notice per conversation. Apple refuses a longer id than 64. */
export const pushApple = (data: PushMessage['data']) => ({ headers: { 'apns-priority': '10', 'apns-collapse-id': pushTag(data).slice(0, 64) }, payload: { aps: { sound: 'default' } } });
const logger = new Logger('Push');

/** A browser belongs to a shop, and these are what the shop itself just did: no alert for one's own tap. */
const ownSteps = new Set(['VENDOR_STATUS', 'VENDOR_READY']);

/** People told at the same time, and how long one round starts new sends: the rest waits for the next round. */
const atOnce = 8, roundMs = 20_000;

/**
 * Sends the waiting real-order notices once. Returns how many pushes went out. Never throws. A phone or browser whose
 * service does not answer holds up nobody else: people are told side by side, each one's notices in the order written.
 */
export async function sendPendingPushes(db: PrismaService, sender = pushSender(), web = webPushSender(), stopping = () => false): Promise<number> {
  if (!sender && !web) return 0;
  let sent = 0, broken = false;
  const started = Date.now();
  const each = async <T extends { recipientId: string }>(rows: T[], one: (row: T) => Promise<void>) => {
    const people = new Map<string, T[]>();
    for (const row of rows) people.set(row.recipientId, [...people.get(row.recipientId) ?? [], row]);
    const lines = [...people.values()];
    await Promise.all(Array.from({ length: Math.min(atOnce, lines.length) }, async () => {
      for (let line = lines.shift(); line; line = lines.shift()) for (const row of line) {
        if (broken || stopping() || Date.now() - started > roundMs) return;
        try { await one(row); } catch (error) { broken = true; logger.warn({ event: 'push.round.failed', message: error instanceof Error ? error.message : 'unknown' }); }
      }
    }));
  };
  /** Tells every phone and browser of one person. False: nobody was reached and at least one try failed, so try again. */
  const tell = async (userId: string, message: Omit<PushMessage, 'token'>) => {
    const devices = await db.deviceToken.findMany({ where: { userId, user: { isActive: true } }, select: { id: true, token: true, platform: true } });
    let failed = false, reached = false;
    await Promise.all(devices.map(async d => {
      if (d.platform === 'WEB' && ownSteps.has(message.data.kind)) return;
      try {
        const result = d.platform === 'WEB' ? await web?.send(d.token, { title: message.title, tag: pushTag(message.data), ...message.data }) : await sender?.send({ token: d.token, ...message });
        if (result === 'UNREGISTERED') await db.deviceToken.deleteMany({ where: { id: d.id } });
        else if (result === 'SENT') { sent++; reached = true; }
      } catch (error) {
        failed = true; const why = error instanceof Error ? error.message : 'unknown';
        if (why !== leftAlone) logger.warn({ event: 'push.send.failed', platform: d.platform, message: why });
      }
    }));
    // Once one device has it, trying again would ring that one every round until the notice is too old.
    return reached || !failed;
  };
  // Staff browsers: what waits for a decision (management/inbox.ts). Beside the notices, so neither waits for the other.
  const staff = sendStaffAlerts(db, web ?? null);
  try {
    const since = new Date(Date.now() - 15 * 60_000);
    const rows = await db.chatNotice.findMany({ where: { pushedAt: null, createdAt: { gt: since }, order: { isSandbox: false } }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, orderId: true, kind: true, recipientId: true, channel: true, messageId: true } });
    await each(rows, async row => {
      const chat = row.kind === 'CHAT_MESSAGE' ? await db.chatMessage.findUnique({ where: { id: row.messageId }, select: { sequence: true, senderRole: true } }) : null;
      // Read on the screen before the push went out: nothing to tell.
      if (chat && await db.chatRead.count({ where: { orderId: row.orderId, channel: row.channel, actorId: row.recipientId, lastSequence: { gte: chat.sequence } } })) {
        await db.chatNotice.updateMany({ where: { id: row.id, pushedAt: null }, data: { pushedAt: new Date() } });
        return;
      }
      const told = await tell(row.recipientId, { title: (chat && chatTitles[chat.senderRole]) ?? titleOf(row.kind), data: { orderId: row.orderId, kind: row.kind, noticeId: row.id, ...(chat ? { channel: row.channel } : {}) } });
      // A failure is retried in the next round until the notice is 15 minutes old; the in-app notice stays either way.
      if (told) await db.chatNotice.updateMany({ where: { id: row.id, pushedAt: null }, data: { pushedAt: new Date() } });
    });
    // Order-anything notices (src/anything/anything-orders.ts), the same way: in-app list stays, push tried for 15 minutes.
    // One already read in the app, such as a message read on the open chat screen, does not ring.
    const anything = await db.anythingOrderNotice.findMany({ where: { pushedAt: null, readAt: null, createdAt: { gt: since } }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, anythingOrderId: true, kind: true, recipientId: true } });
    await each(anything, async row => {
      const told = await tell(row.recipientId, { title: anythingNoticeTitles[row.kind] ?? 'في تحديث على طلبك', data: { anythingOrderId: row.anythingOrderId, kind: row.kind, noticeId: row.id } });
      if (told) await db.anythingOrderNotice.updateMany({ where: { id: row.id, pushedAt: null }, data: { pushedAt: new Date() } });
    });
    // Shop and pharmacy conversations (chat/pharmacy-chat.ts): who wrote, never the text; a message already read is not pushed.
    const pharmacy = await db.pharmacyChatNotice.findMany({ where: { pushedAt: null, createdAt: { gt: since } }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, conversationId: true, kind: true, recipientId: true, messageId: true } });
    await each(pharmacy, async row => {
      const message = await db.pharmacyChatMessage.findUnique({ where: { id: row.messageId }, select: { sequence: true, senderRole: true, ...messageCategory } });
      if (!message || await db.pharmacyChatRead.count({ where: { conversationId: row.conversationId, actorId: row.recipientId, lastSequence: { gte: message.sequence } } })) {
        await db.pharmacyChatNotice.updateMany({ where: { id: row.id, pushedAt: null }, data: { pushedAt: new Date() } });
        return;
      }
      const told = await tell(row.recipientId, { title: pharmacyNoticeTitle(message.senderRole, message.conversation.branch.vendor.category), data: { pharmacyChatId: row.conversationId, kind: row.kind, noticeId: row.id, channel: pharmacyChannel, url: '/merchant/pharmacy-chats' } });
      if (told) await db.pharmacyChatNotice.updateMany({ where: { id: row.id, pushedAt: null }, data: { pushedAt: new Date() } });
    });
    // Doctor bookings (clinics/clinic-notices.ts): the customer's phone, or the browser of the clinic's desk. The alert never
    // says a name, a doctor or a specialty; a turn that already passed or was read on the screen does not ring.
    const clinics = await db.clinicNotice.findMany({ where: { pushedAt: null, readAt: null, appointmentId: { not: null }, createdAt: { gt: since } }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, appointmentId: true, kind: true, recipientId: true } });
    await each(clinics, async row => {
      const page = clinicNoticePage(row.kind), told = await tell(row.recipientId, { title: clinicNoticeTitles[row.kind] ?? 'في تحديث على حجز الدكتور', data: { doctorBookingId: row.appointmentId!, kind: row.kind, noticeId: row.id, ...(page ? { url: page } : {}) } });
      if (told) await db.clinicNotice.updateMany({ where: { id: row.id, pushedAt: null }, data: { pushedAt: new Date() } });
    });
    await db.deviceToken.deleteMany({ where: { lastSeenAt: { lt: new Date(Date.now() - 90 * 86_400_000) } } });
  } catch (error) { logger.warn({ event: 'push.round.failed', message: error instanceof Error ? error.message : 'unknown' }); }
  return sent + await staff;
}

const perUser = new AttemptLimit('push:devices', 30, 'Too many device updates; try again later', 429, 3600);

const browserToken = (token: string) => { const found = webSubscription(token); if (!found) throw new BadRequestException('Invalid browser subscription'); return JSON.stringify(found); };

@Injectable()
export class DeviceService {
  constructor(private readonly db: PrismaService) {}
  /** The app registers its push token after sign-in and at each start. A token moves to whoever signed in last, and goes
   *  when that sign-in is ended from elsewhere (identity.ts, endSessions). */
  async register(user: Principal, body: unknown, sessionId: string) {
    const input = object(body, ['token', 'platform', 'appVersion']), token = text(input.token, 'token', 4096);
    if (token.length < 20 || input.platform !== 'WEB' && /\s/.test(token)) throw new BadRequestException('Invalid token');
    if (input.platform !== 'ANDROID' && input.platform !== 'IOS' && input.platform !== 'WEB') throw new BadRequestException('Only Android, iPhones and browsers are supported');
    const platform = input.platform, stored = platform === 'WEB' ? browserToken(token) : token;
    const appVersion = input.appVersion === undefined || input.appVersion === null ? null : text(input.appVersion, 'appVersion', 40);
    await perUser.hit(this.db, user.id);
    return this.db.$transaction(async tx => {
      await tx.deviceToken.upsert({ where: { token: stored }, create: { userId: user.id, token: stored, platform, appVersion, sessionId }, update: { userId: user.id, appVersion, sessionId, lastSeenAt: new Date() } });
      // At most five phones and browsers per person: the oldest drops out.
      const extra = await tx.deviceToken.findMany({ where: { userId: user.id }, orderBy: { lastSeenAt: 'desc' }, skip: 5, select: { id: true } });
      if (extra.length) await tx.deviceToken.deleteMany({ where: { id: { in: extra.map(d => d.id) } } });
      return { registered: true, provider: (platform === 'WEB' ? webPushSender() : pushSender()) ? 'ON' : 'OFF' };
    });
  }
  /** «جرّب الإشعار»: a real push to this one browser, so the shop knows that alerts reach it. */
  async test(user: Principal, body: unknown) {
    const token = browserToken(text(object(body, ['token']).token, 'token', 4096)), web = webPushSender();
    await perUser.hit(this.db, user.id);
    const device = await this.db.deviceToken.findFirst({ where: { token, userId: user.id }, select: { id: true } });
    if (!web || !device) return { sent: false };
    try {
      const result = await web.send(token, { title: 'الإشعارات شغالة • هتوصلك الطلبات الجديدة هنا', tag: 'tayarak-test', kind: 'TEST' });
      if (result === 'UNREGISTERED') await this.db.deviceToken.deleteMany({ where: { id: device.id } });
      return { sent: result === 'SENT' };
    } catch (error) { logger.warn({ event: 'push.test.failed', message: error instanceof Error ? error.message : 'unknown' }); return { sent: false }; }
  }
  /** Sign-out: this phone stops receiving this person's pushes. */
  async remove(user: Principal, body: unknown) {
    const token = text(object(body, ['token']).token, 'token', 4096);
    await this.db.deviceToken.deleteMany({ where: { token: token.startsWith('{') ? browserToken(token) : token, userId: user.id } });
    return { removed: true };
  }
}

@Controller('api/devices')
class DeviceController {
  constructor(private readonly devices: DeviceService) {}
  /** The key the browser asks the person to allow; null while browser push is off. */
  @Get('web-key') @Header('Cache-Control', 'no-store') webKey() { return { publicKey: webPushSender()?.publicKey ?? null }; }
  @Post('test') @HttpCode(200) @Header('Cache-Control', 'no-store') test(@Req() r: AuthRequest, @Body() b: unknown) { return this.devices.test(r.principal, b); }
  @Post() @Header('Cache-Control', 'no-store') register(@Req() r: AuthRequest, @Body() b: unknown) { return this.devices.register(r.principal, b, r.sessionId); }
  @Delete() @Header('Cache-Control', 'no-store') remove(@Req() r: AuthRequest, @Body() b: unknown) { return this.devices.remove(r.principal, b); }
}

@Module({ controllers: [DeviceController], providers: [DeviceService] })
export class DeviceModule {}
