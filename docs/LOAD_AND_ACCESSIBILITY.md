# Load, concurrency and accessibility

Measured on 3 December 2026 on one developer computer. The API, PostgreSQL and the clients shared it, so these numbers show weak points and say nothing about a production server.

## Load

Run it after a build, with the demo stopped: `corepack pnpm --filter @tayarak/api load`. It creates its own temporary schema and removes it. `LOAD_CONCURRENCY` and `LOAD_REQUESTS` change the size.

Data: 300 shops, 60,000 products, 30,000 orders, 3,000 help requests, 150 Riders. 25 requests at a time, 250 for each of 21 screens.

| Screen | Median before | Median after | 95% after |
|---|---|---|---|
| Customer search | 506 ms | 134 ms | 235 ms |
| Staff overview | 806 ms | 73 ms | 118 ms |
| Staff order list | 282 ms | 141 ms | 221 ms |
| Shop, all orders | 123–632 ms | 84 ms | 107 ms |
| The other 17 screens | 34–224 ms | 37–111 ms | under 420 ms |

What changed (`20261203007000_catalog_speed` and the queries): a stored search form of each product name, an index for products that wait for review, an index for a region's newest orders, and counts that no longer group a whole table.

## Many buyers, few pieces

60 customers tried to buy 25 pieces of one product at the same moment.

| | Orders | Pieces left | Customers refused for no reason |
|---|---|---|---|
| Before | 5–9 | 16–20 | 51–55 |
| After | 25 | 0 | 0 |

Money and stock were always right: nobody paid for a missing piece. But most buyers were told that the data had changed while pieces were still there.

- Cart and price requests change only the customer's own rows, so they now use `REPEATABLE READ` with their version checks. They no longer collide with other customers.
- Orders stay `SERIALIZABLE`. Buyers of the same product wait for each other inside the server instead of failing in the database. With several servers the database still decides, and a few more retries are possible.
- `test/quality.test.mjs` repeats this with 20 customers and 8 pieces in every test run.

## Accessibility

| Check | Result |
|---|---|
| Customer app, 12 screens, 360 px wide, text at 100% and 200% | no cut-off layout; every button has a name and at least 48 px. Two screens (cart and search) failed at 200% and were fixed |
| Rider app, 3 tabs, same sizes | same |
| Portal, every screen of 5 roles at 1360 and 360 px, with panels open | 92 views, no axe WCAG 2.2 A/AA violation, no sideways scrolling, no console error. One page scrolled sideways at 360 px and was fixed |

These checks are `accessibility_test.dart` in both apps. They do not replace a person: nobody has used the product with TalkBack, VoiceOver or NVDA yet.

## Not measured

A production server, several API servers, a real network, hours of continuous use, and phones with little memory.
