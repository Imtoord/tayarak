# Support desk

Code: `apps/api/src/support/support.ts`, portal `/support` and `/merchant/help`, shared app screens `packages/tayarak_api/lib/support_screen.dart`. Migration: `20261203004000_support_desk`. Tests: `apps/api/test/support.test.mjs`, `apps/admin/test/support.test.mjs`, `packages/tayarak_api/test/support_test.dart`.

## Flow

1. A customer, Rider or shop opens a request, about one of their own orders or about nothing in particular.
2. Support and administrators of that region see it in `/support`. Whoever has waited longest comes first.
3. A reply shows as «طيارك», never with the name of a colleague. A team note stays inside the team.
4. The person replies, or closes the request. A reply within 7 days opens it again.

| Status | Waits for |
|---|---|
| `OPEN` | the team |
| `WAITING` | the person who asked |
| `RESOLVED` | nobody |

## API

| Route | Who |
|---|---|
| `POST /api/support/tickets` `{ topic, message, orderId?, regionId? }` | customer, Rider, shop. A shop sends the id of its own part of the order |
| `GET /api/support/tickets?before=` | own requests |
| `GET /api/support/tickets/:id`, `POST …/messages`, `PATCH …` | the person who asked, or staff of the region. Everybody else gets 404 |
| `GET /api/support/desk?regionId&view=OPEN\|MINE\|WAITING\|RESOLVED` | `SUPPORT`, `ADMIN`, `SUPER_ADMIN` |
| `GET /api/support/orders?regionId&search=` | same. Six-character order number, or the exact phone |
| `GET /api/support/orders/:id` | same |

`regionId` can be left out when the account has only one region.

## Limits and privacy

- Order search never lists orders by part of a phone. The order view has no phone, address, position or payment evidence. Each search and each view is in the audit log with the employee's id, and the searched phone is not stored.
- Five unfinished requests per person, 20 messages per minute, 500 messages per request, 2,000 characters per message.
- A shop gets the short order number only, not the id of the whole order.
- A request never changes an order, a payment or a refund. Those stay in their own screens.

`SUPPORT_DESK_ENABLED` is off by default. The offline demo turns it on. Before real use, the owner decides how long conversations are kept; nothing deletes them yet.

## Short order numbers

The customer, Rider, shop and staff now see the same six characters for one order. Before this, a shop card had no number to compare at pickup.
