import type { WebSession } from './web-session.mjs';
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export type ReturnEvent = { version: number; kind: string; state: string; reason: string | null; note?: string | null; byMe: boolean; occurredAtCairo: string };
export type ReturnCase = { id: string; origin: 'CANCELLATION' | 'AFTER_DELIVERY'; orderId: string; vendorOrderId: string; reason: string; state: string; version: number; isClosed: boolean; branchLabel: string; vendorName: string; branchAddress?: string; regionId?: string; items: { name: string; qty: number }[]; goodsPiasters: number; openedAtCairo: string; events: ReturnEvent[]; actions: string[] };
export type Cancellation = { id: string; status: string; customerReason: string; requestedAtCairo: string; resolvedAtCairo: string | null; orderId: string; orderStatus: string; orderVersion: number; productsTotalPiasters: number; deliveryFeePiasters: number; branches: { vendorOrderId: string; label: string; status: string; itemTotalPiasters: number; returnCaseId: string | null; handoverUnclear?: boolean }[]; riderName: string | null; otherMastersWaiting: number; routeStillFrozen: boolean; canProcess: boolean };
export type RecoveryPage<T> = { items: T[]; nextBefore: string | null };
export const caseStates: Record<string, { label: string; tone: Tone }>;
export const reasonLabels: Record<string, string>;
export const eventLabels: Record<string, string>;
export const actionForms: Record<string, { label: string; confirm: string; danger?: boolean; note?: boolean; reasons?: string[] }>;
export function parseCase(row: unknown): ReturnCase;
export function parseCancellation(row: unknown): Cancellation;
export function sandboxList<T>(read: () => Promise<T>): Promise<T | null>;
export function parsePage<T>(page: unknown, parse: (row: unknown) => T): RecoveryPage<T>;
export function cancellationPlan(row: Cancellation, holder?: Record<string, boolean>): { delivered: boolean; collected: number; stopped: number; returns: number };
/** What a screen does after its step: read the rows again, and with `done` also empty or close the form once it was recorded; it gets the service's answer. */
export type After = (() => Promise<void>) | { reload?: () => Promise<void>; done: (answer: unknown) => void | Promise<void> };
export function followUp(after: After | null, recorded: boolean, answer?: unknown): Promise<void>;
export function busyAgain(): ApiError;
export class RecoveryCommands {
  readonly pending: { path: string } | null;
  constructor(session: WebSession, newKey?: () => string, check?: <T>(row: T) => T);
  send(path: string, body: Record<string, unknown>, method?: string, picture?: Blob): Promise<unknown>;
  retry(): Promise<unknown>;
}
export function recoveryFigures(requests: Pick<Cancellation, 'canProcess'>[], cases: Pick<ReturnCase, 'actions' | 'state'>[]): { cancellations: number; cases: number; mine: number; withRider: number };
