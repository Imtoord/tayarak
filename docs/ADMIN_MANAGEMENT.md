# Admin and merchant management screens

Branch `claude/d6a-admin-management`, stacked on `claude/d5a-settlements`. The portal now covers the management API that already existed. No migration, provider or money movement.

| Screen | Who | What it does |
|---|---|---|
| `/catalog` | merchant (own branches), regional admin | Add and edit products: price, stock, weight, volume, availability. They show to customers at once; an administrator can hide one. |
| `/vendors` | regional admin | Add a shop with its first branch, add branches, rename, open or close a branch. |
| `/riders` | regional admin | Status, vehicle, load limits, cash limit, order limit, weekly or monthly commission statement. |
| `/pricing` | regional admin | New tariff versions with worked examples, older versions, operating limits per vehicle. |
| `/orders` | regional admin | Read-only list of whole orders by state, with each shop's items. |

`/overview` (added on `claude/d6b-overview-demo`) shows a region's open work as links to the screen that handles it, today's numbers in Cairo time, and a log of settings changes with who and why. The log covers shops, branches, products, Riders, prices, limits and return policy. Customer text, chat and finance evidence stay in their own screens. The log has no region column, so a change is shown to staff of the region the record belongs to now.

## How a screen is laid out

Every screen of the portal follows the same order, so a person who knows one knows the rest (shared pieces in `src/app/ui.tsx` and `globals.css`):

1. **The top bar** holds the name of the screen, the region, one round refresh button and the main action. The region is chosen once: every screen opens on it until another is chosen or somebody else signs in (`work-region.mjs`). It stays in memory only.
2. **One short line** says what the page is for. Anything longer is behind «إزاي بتشتغل؟».
3. **Figures, then views, then the list.** A figure that needs somebody is red. A view (segments) or a single choice reads at once; a form with several filters has one button.
4. **A row** opens with the arrow at its end. On a phone a table reads as one card a row, or is narrow enough to fit.
5. **An empty list** says what will appear there, and gives the button when there is something to do.
6. **One red button** for the main step. A main step that is not ready yet is grey.

A shop with one branch is named once (`names.mjs`). Decision codes and setting names stay out of the text people read. Limits are shown in minutes and kilometres; the form names the unit it takes. The demo money pages (`/finance`, `/finance/payments`, `/finance/settlements`) lead to `/finance/live` on a server where the demo is off, and the menu opens `/finance/live` when real cash orders are on.

## Rules the screens follow

- Everything a shop adds or changes in its menu is immediate (owner, 1 January 2027). An administrator hides a product by clearing «يظهر للعملاء» in its form, and no edit by the shop brings it back. Only a pharmacy's new products, names, weights and volumes wait for review, and its form says so.
- Edits carry the version that was read. If someone else saved first, the server refuses and nothing is overwritten. Branch edits have no version in the existing API, so the last save wins there.
- Every change needs a reason, which goes to the audit log.
- If the connection drops after sending, the screen keeps the same command and key and blocks other edits until that one is resolved.
- A tariff is never edited. A new version applies to new quotes only; existing orders keep their fee and commission. The examples use the server's formula, and a test compares the two.
- Closing a branch hides it and stops its orders that the Rider has not collected yet, until it opens again. A Rider set to inactive finishes the current trip; a suspended Rider stops at once. The screens say this before saving.
- A Rider's vehicle cannot change while they carry orders.
- Pharmacy shops can be recorded but stay hidden from customers.
- Quantities and money are typed as decimals, in Arabic or Latin digits, and sent as exact integers.

## API changes

- `GET admin/regions/:id/overview` and `GET admin/regions/:id/activity?before=`: regional admins only, no new tables.
- `GET orders/:id` returns `deliveryFeePiasters`, or `null` when the order was made without a quote.
- `GET admin/riders` returns the Rider's display name in a stable order. It does not return the phone number.
- `PUT admin/riders` accepts an optional `settlementCycle` of `WEEKLY` or `MONTHLY`. Leaving it out keeps the current one. Closed statements are not recalculated.

## Limits

- Accounts are still created with the existing staff tool. These screens do not create logins.
- Branch location cannot be moved after creation, and the Rider list shows the first 100 in a region.
- The numbers in the lab are fixtures, not approved prices.
- Product pictures are not built: they need storage and a content review decision.
