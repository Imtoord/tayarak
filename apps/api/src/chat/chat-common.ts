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
export type Row = { id: string; sequence: number; senderId: string; senderRole: string; body: string; kind: string; createdAt: Date };
export const shown = (row: Row, actorId: string) => ({ id: row.id, sequence: row.sequence, senderRole: row.senderRole, body: row.body, kind: row.kind, createdAt: row.createdAt, mine: row.senderId === actorId, fromStaff: staffRoles.includes(row.senderRole), createdAtCairo: cairo.format(row.createdAt) });
export const rowSelect = { id: true, sequence: true, senderId: true, senderRole: true, body: true, kind: true, createdAt: true } as const;
