import { NotFoundException, StreamableFile } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { cleanJpeg } from '../commerce/jpeg';
import { AttemptLimit } from '../identity/identity';
import { readPicture } from '../media/upload';

/** What order chat and order-anything chat share (chat.ts, anything-chat.ts). */

/**
 * Real conversations are on only when LIVE_CHAT_ENABLED=true, which the owner sets after deciding chat retention
 * (D7, RETENTION_CHAT_DAYS).
 */
export const liveChatEnabled = () => process.env.LIVE_CHAT_ENABLED === 'true';
/** The staff chat inbox (support, admin): read every conversation of their regions, pause one, write as support. Off by default. */
export const staffChatEnabled = () => process.env.CHAT_STAFF_INBOX_ENABLED === 'true';
export const staffRoles = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'];
export const cairo = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' });
export const preview = (body: string) => body.length > 80 ? `${body.slice(0, 79)}…` : body;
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
