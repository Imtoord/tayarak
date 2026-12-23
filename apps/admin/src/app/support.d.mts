import type { Tone } from './recovery.mjs';
export type Ticket = { id: string; code: string; topic: string; status: 'OPEN' | 'WAITING' | 'RESOLVED'; version: number; orderId: string | null; orderCode: string | null; createdAt: string; lastMessageAt: string; preview: string; lastFromStaff: boolean; unread?: boolean; openedBy?: string; openerRole?: string; assignedTo?: string | null; mine?: boolean; waitingMinutes?: number | null; late?: boolean };
export type Message = { id: string; body: string; fromStaff: boolean; mine: boolean; createdAt: string; internal?: boolean; author?: string };
export type Thread = Ticket & { messages: Message[] };
/** A shop order, a parcel or a personal ride: they share one order record. */
export type OrderKind = 'STORE' | 'PARCEL' | 'RIDE';
export type Found = { id: string; code: string; kind?: OrderKind; status: string; createdAt: string; customerName: string; shopCount: number };
export type OrderFacts = { id: string; code: string; kind?: OrderKind; fulfilment?: 'DELIVERY' | 'PICKUP'; status: string; canCancelLive?: boolean; deliveryPhotos?: { id: string; uploadedAt: string; deletedAt: string | null }[]; createdAt: string; deliveryBy: string | null; deliveredAt: string | null; vehicleType: string | null; productsTotalPiasters: number; goodsPiasters: number; deliveryFeePiasters: number; customerName: string; riderName: string | null; acceptedAt: string | null; dispatchState: string | null; cancellation: { status: string; createdAt: string } | null; tickets: { id: string; code: string; status: Ticket['status']; topic: string }[]; shops: { id: string; name: string; status: string; billed?: boolean; itemTotalPiasters: number; readyAt: string | null; items: string[]; removed?: string[] }[] };
export const topics: Record<string, string>;
export const askers: Record<string, string>;
export const shopStates: Record<string, string>;
export function parseTickets(page: unknown): { items: Ticket[]; nextBefore: string | null; openCount: number };
export function parseThread(row: unknown): Thread;
export function parseFound(page: unknown): Found[];
export function parseOrderFacts(row: unknown): OrderFacts;
export function ticketState(row: Ticket, desk: boolean): { label: string; tone: Tone };
export function orderAnswer(row: Pick<OrderFacts, 'kind' | 'fulfilment' | 'status' | 'canCancelLive' | 'riderName' | 'cancellation' | 'shops'>): string;
export function plain(value: string): string;
export function moment(value: string, locale?: string): string;
