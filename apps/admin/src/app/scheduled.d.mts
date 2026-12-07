export type UpcomingShop = { id: string; status: string; name: string };
export type Upcoming = { id: string; orderCode: string; status: string; isSandbox: boolean; scheduledFor: string; dispatchAt: string | null; scheduleIssue: string | null; dispatchStarted: boolean; dispatchState: string | null; shops: UpcomingShop[] };
export function slotText(iso: unknown): string;
export function scheduledBadge(iso: string): string;
export function clockWaiting(order: { dispatchAt?: string | null }, now?: number): boolean;
export const dispatchLabels: Record<string, string>;
export const issueLabels: Record<string, string>;
export function parseUpcoming(raw: unknown): Upcoming[];
export function upcomingLine(row: Upcoming, now?: number): string;
