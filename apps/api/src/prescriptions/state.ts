/**
 * How a prescription request becomes an order (owner decision, 13 December 2026).
 *
 * A request is not an order. It becomes one at exactly one moment: the customer accepts a priced offer. Nothing
 * else creates an order, and an unaccepted request can never reach dispatch. A pharmacist who finds something
 * missing after acceptance sends a revision, and the order does not change until the customer accepts it — no
 * silent edits, and the price charged is the price the customer accepted.
 *
 * The transitions live here, apart from the database, so every one of them can be tested directly.
 */
export type RequestStatus = 'SUBMITTED' | 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED';
export type RequestAction = 'OFFER' | 'REVISE' | 'ACCEPT' | 'DECLINE' | 'ABANDON';

const terminal: RequestStatus[] = ['DECLINED', 'CANCELLED'];

export class IllegalTransition extends Error {}

/** The status after an action, or an error when the action is not allowed from this status. */
export function transition(status: RequestStatus, action: RequestAction): RequestStatus {
  if (terminal.includes(status)) throw new IllegalTransition(`A ${status.toLowerCase()} request cannot change`);
  switch (action) {
    // The pharmacist prices it, or prices it again before anyone accepted.
    case 'OFFER':
    case 'REVISE':
      if (status === 'SUBMITTED' || status === 'OFFERED' || status === 'ACCEPTED') return 'OFFERED';
      throw new IllegalTransition(`Cannot offer from ${status}`);
    // The customer agrees: this is the only transition that creates an order.
    case 'ACCEPT':
      if (status === 'OFFERED') return 'ACCEPTED';
      throw new IllegalTransition(`Cannot accept from ${status}`);
    case 'DECLINE':
      if (status === 'SUBMITTED' || status === 'OFFERED') return 'DECLINED';
      // Once an order exists, ending it is the order's business, not the request's.
      throw new IllegalTransition(`Cannot decline from ${status}`);
    case 'ABANDON':
      if (status === 'SUBMITTED' || status === 'OFFERED') return 'CANCELLED';
      throw new IllegalTransition(`Cannot abandon from ${status}`);
  }
}

/** Whether this action is the one that brings an order into being. Only acceptance does. */
export function createsOrder(action: RequestAction): boolean {
  return action === 'ACCEPT';
}

/** Whether an order may exist for this status: never before acceptance. */
export function mayDispatch(status: RequestStatus): boolean {
  return status === 'ACCEPTED';
}
