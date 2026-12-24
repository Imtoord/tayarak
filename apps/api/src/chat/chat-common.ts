import { NotFoundException, StreamableFile } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { cleanJpeg } from '../commerce/jpeg';
import { AttemptLimit } from '../identity/identity';
import { readPicture } from '../media/upload';

/** What the conversations share: on orders (chat.ts), on order-anything requests (anything-chat.ts), with a shop (pharmacy-chat.ts). */

/**
 * Real conversations are on only when LIVE_CHAT_ENABLED=true, which the owner sets after deciding chat retention
 * (D7, RETENTION_CHAT_DAYS).
 */
export const liveChatEnabled = () => process.env.LIVE_CHAT_ENABLED === 'true';
/** The staff chat inbox (support, admin): read every conversation of their regions, pause one, write as support. Off by default. */
export const staffChatEnabled = () => process.env.CHAT_STAFF_INBOX_ENABLED === 'true';
export const staffRoles = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'];
/** Rider ↔ shop conversation about one shop's part of an order. */
export const riderShopChannel = (vendorOrderId: string) => `rs-${vendorOrderId}`;
export type ChatKind = 'CUSTOMER_RIDER' | 'CUSTOMER_SHOP' | 'RIDER_SHOP';
export const chatKind = (channel: string): ChatKind => channel === 'rider' ? 'CUSTOMER_RIDER' : channel.startsWith('rs-') ? 'RIDER_SHOP' : 'CUSTOMER_SHOP';
export const cairo = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' });
export const preview = (body: string) => body.length > 80 ? `${body.slice(0, 79)}…` : body;
/**
 * Who stopped a conversation. Only a block by somebody who takes part now counts (`here`): one left behind by a Rider or
 * a shop's worker who is gone would keep the others from writing, and nobody could lift it. `here` is null when the
 * conversation has no two sides now (staff read an old one); every block is then shown. `blockedByMe`: only the person
 * who stopped the messages can allow them again.
 */
export function blockState(blocks: { actorId: string }[], here: string[] | null, actorId?: string) {
  const standing = here ? blocks.filter(b => here.includes(b.actorId)) : blocks;
  return { blocked: standing.length > 0, blockedByMe: standing.some(b => b.actorId === actorId) };
}
/** Where a page of notices goes on: the last notice looked at, of any source (order, request or shop conversation). */
export type NoticeCursor = { id: string; createdAt: Date };
/** One notice of the merged list; `show` answers null when the person may no longer open what it is about. */
export type NoticeRow = NoticeCursor & { show: () => Promise<(Record<string, unknown> & { read: boolean }) | null> };
export const noticePageSize = 20;
/** A person's notices of the last 24 hours, newest first, after the cursor: the same window and order for every source. */
export const noticePage = (recipientId: string, cursor: NoticeCursor | null) => ({
  where: { recipientId, createdAt: { gt: new Date(Date.now() - 24 * 3600000) }, ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}) },
  orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: noticePageSize + 1,
});
/** A picture message: what it carries, and the word an older app shows for it. */
export type ChatPicture = { bytes: Buffer; width: number; height: number; sha256: string };
export const photoBody = 'صورة';
/** Pictures count apart from text (20 messages a minute): this many in an hour, across all conversations of a person. */
export const photoUploads = new AttemptLimit('chat:photo', 40, 'Too many pictures; try again later', 429, 3600);
export async function chatPicture(request: Parameters<typeof readPicture>[0]): Promise<ChatPicture> {
  const picture = cleanJpeg(await readPicture(request));
  return { ...picture, sha256: createHash('sha256').update(picture.bytes).digest('hex') };
}
export const photoData = (picture: ChatPicture) => ({ ...picture, bytes: new Uint8Array(picture.bytes) });
export const photoFile = (row: { bytes: Uint8Array } | null | undefined) => {
  if (!row) throw new NotFoundException();
  return new StreamableFile(Buffer.from(row.bytes), { type: 'image/jpeg' });
};
export type Row = { id: string; sequence: number; senderId: string; senderRole: string; body: string; kind: string; createdAt: Date };
export const shown = (row: Row, actorId: string) => ({ id: row.id, sequence: row.sequence, senderRole: row.senderRole, body: row.body, kind: row.kind, createdAt: row.createdAt, mine: row.senderId === actorId, fromStaff: staffRoles.includes(row.senderRole), createdAtCairo: cairo.format(row.createdAt) });
export const rowSelect = { id: true, sequence: true, senderId: true, senderRole: true, body: true, kind: true, createdAt: true } as const;
