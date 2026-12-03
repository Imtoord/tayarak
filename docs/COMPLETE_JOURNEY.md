# One order, only from the screens

The offline demo (`corepack pnpm demo`) can now take a new cash order from the cart to the Rider's repayment without any hidden command. Test: `apps/api/test/complete-journey.test.mjs`.

| Step | Who | Where |
|---|---|---|
| 1. Cart, address, price, payment, confirmation | customer | customer app |
| 2. Search for a Rider | the service | automatic, every 5 seconds |
| 3. Accept, prepare, ready | shop | `/merchant` |
| 4. Go online, see the offer, accept | Rider | Rider app, «رحلتي» |
| 5. «دفعت للمحل» | Rider | the next stop |
| 6. «استلمت المبلغ ده» | shop | order card |
| 7. Confirm the payment | finance | `/finance/payments` |
| 8. «سلّمت المندوب», then «استلمت البضاعة من المحل» | shop, Rider | order card, next stop |
| 9. «سلّمت الطلب للعميل», then «استلمت طلبي كله» | Rider, customer | both apps |
| 10. Repay the Rider: customer records, Rider confirms, finance confirms | three people | both apps and `/finance/payments` |

Steps 5–7 repeat for each shop that the Rider pays. A cancellation, return or dispute can start from the same screens ([SANDBOX_RECOVERY.md](SANDBOX_RECOVERY.md)).

## What is simulated

- **The payment company.** `POST /api/finance/claims/:id/simulated-confirmation` signs the mock event that the existing confirmation already checks. The payer's record, the receiver's confirmation and an independent third person are all still required. It works only with the mock provider on, `NODE_ENV=test` and a `_test` database. Nothing leaves the machine.
- **The Rider's position.** Only a build with `SIMULATED_POSITION=true` (the demo) sends a fixed point, and after each stop that stop's point. No app reads the device's GPS. A normal build says that positioning is not available yet.
- **Roads and distances**, as before.

## Dispatch behaviour

- The worker looks for a Rider for up to 10 minutes before the order goes to staff. Staff can also press «دوّر على مندوب تلقائي» or choose a Rider in `/operations`. Outside the demo the worker still needs `DISPATCH_WORKER_ENABLED=true`.
- The checkout first suggests a vehicle that has a Rider online. It shows only whether one exists, never who or where.
- An offer shows the Rider the shops, distance, their own share and the cash they must pay. The customer's address appears after acceptance, and only to that Rider.
