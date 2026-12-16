export type PharmacyConversation = { id: string; branchId: string; pharmacyName: string; branchLabel: string; customerName: string | null; unread: number; closed: boolean; last: { body: string; mine: boolean; photo: boolean; createdAtCairo: string } | null };
export type PharmacyBranch = { id: string; label: string; pharmacyName: string; open: boolean };
export type PharmacyConversations = { items: PharmacyConversation[]; branches: PharmacyBranch[]; unreadTotal: number; retentionDays: number };
export const pharmacyNote: string;
export const pharmacyQuick: string[];
export function parseConversations(page: unknown): PharmacyConversations;
export function showsPharmacyMenu(page: unknown): boolean;
export function conversationLine(row: PharmacyConversation): { who: string | null; branch: string; preview: { key: string | null; params: Record<string, string> } };
export function closedNotice(page: PharmacyConversations): string;
