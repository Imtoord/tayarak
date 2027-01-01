export type InboxKind = 'joinRequests' | 'riderPhotos' | 'shopImages' | 'productsToReview' | 'needsDispatch' | 'cancellations' | 'liveReturns' | 'supportOpen' | 'chatReports' | 'reviewAppeals' | 'clinicComplaints';
export type InboxItem = { key: InboxKind; count: number; href: string; latest: string | null };
export type Inbox = { items: InboxItem[]; total: number };
export const inboxLabels: Record<InboxKind, string>;
export function parseInbox(body: unknown): Inbox;
export function arrivedSince(before: Inbox | null, after: Inbox): InboxKind[];
export function shownCount(count: number): string;
export function countsByHref(inbox: Inbox): Record<string, number>;
