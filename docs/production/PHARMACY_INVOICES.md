# Pharmacy invoices (فاتورة الصيدلية) — a prescription answered with a priced, numbered invoice

## Decision and status

On 31 December 2026 the owner asked for the pharmacy to work like a shop and approved the design («تمام عدل»): the
customer photographs the prescription, the pharmacy reads it and answers with an invoice, and the customer orders that
invoice from the normal cart. This replaces the decision of 25 December 2026 (medicine ends at the chat and the
administration sends a Rider by phone) **for a local build with synthetic data only**.

**Closed by default everywhere, and not to be opened for real people yet.** Before that: a licensed pharmacist and
counsel approve selling and delivering medicine this way, the prescription data (Law 151 of 2020) and the wording; the
Google Play listing and its health declarations are changed (docs/release/PLAY_LISTING.md says medicines are not
available, docs/release/DATA_SAFETY.md point 10); and the period for keeping medicine names is decided.

## The flow

1. The customer sends the prescription as a photo in the pharmacy conversation (PHARMACY_CHAT.md).
2. The pharmacist writes the invoice beside the photo: each medicine, how many and its price; «بديل» for a substitute,
   «مش متوفر» for one that is missing (shown, not counted), and a note. They state that they read the prescription and
   that it has no controlled medicine.
3. The invoice arrives in the conversation with a number, `RX-` and six digits.
4. In the conversation the customer presses «ضيفها للسلة»; the invoice says «تم إضافتها للسلة» and offers «شوف السلة».
   That opens the normal cart on a sheet over the chat, and after «أكّد الطلب» the customer is back in the same
   conversation (owner, 31 December 2026). The number is not typed anywhere in the app; the call below stays.
5. The same cart takes products of any other shop. It is one order, one Rider, one delivery fee.
6. The pharmacy accepts or refuses its part like any shop. If it refuses, the rest of the order goes on. Before «الطلب
   جاهز» it ticks that the medicines were checked and that the bag is closed with the invoice number on it.

## Rules

- **Only its customer.** For anybody else the number does not exist (404). Number lookups are limited per person.
- **Ordered once.** The database refuses a second order of the same invoice. For the same medicines again the customer
  asks the pharmacy, which can start a new invoice from the old one.
- **No time limit.** An invoice waits until it is ordered or the pharmacy cancels it.
- **Never changed.** A correction is a new invoice with a new number; the old one is cancelled in the same step. The
  database refuses to change a sent invoice's lines or total.
- **Whole.** It has no quantity in the cart, and nothing is taken out of it after the order.
- **Real orders only**, cash on delivery, inside the region's limit per order. A shop's discount code never covers it.
- **No ordinary return** through the app for a pharmacy's part.
- A short list of controlled substances is refused by name (`src/chat/pharmacy-invoices.ts`). It is a safety net, not a
  legal list; the pharmacist's statement is the rule until counsel gives one.

## Who sees the medicines

Their names are stored on the invoice alone. The order line says «طلب صيدلية RX-…».

| Person | Sees |
|---|---|
| The customer it was written for | everything |
| Active staff of that pharmacy branch | everything, and the customer's name; not that it waits in a cart |
| The Rider, other shops of the order, support, finance, admins | the number and the amount, never a medicine |

Audit rows (`PHARMACY_INVOICE_SENT`, `PHARMACY_INVOICE_CANCELLED`) hold the number, the total and counts, never a name.

## Switches

All of these must be open; `pharmacyInvoicesOpen` in `src/commerce/invoice-cart.ts` checks them on every step.

| Gate | Default |
|---|---|
| `PHARMACY_INVOICES_ENABLED=true` on the server | off |
| `LIVE_CHAT_ENABLED=true` and the region in `LIVE_COD_REGIONS` | off |
| Region switch `PHARMACY_INVOICES` («فواتير الصيدليات» at `/rollout`, super admin) | closed |
| Region switches `PHARMACY_CHAT`, `CHAT`, `SHOP_ORDERS` | `PHARMACY_CHAT` closed, the others open |

Closing one stops new invoices and new orders of old ones. An order already placed goes on.

## Going back to an older version

The versions before this one run on the new schema: on 31 December 2026 the browser journeys of `22ea0c8` passed on it. That
holds only while no `RegionServiceSwitch` row has the service `PHARMACY_INVOICES`. Pressing that switch once writes such a
row, whether it opens or closes the service, and an older version cannot read it: its Prisma client refuses the value, and
every page that asks which services are open answers 500. So:

- Do not press the switch in an area before invoices are really wanted there.
- After it was pressed, going back needs those rows removed first, with the API stopped, and a note of what they said. The
  newer version reads a missing row as closed.

## Keeping

`RETENTION_PHARMACY_INVOICE_DAYS` has **no default**: until the owner sets it nothing is deleted. After that many days
from the order or the cancellation the medicines and the note are deleted; the number, the total and the order line
stay for the accounts. Prescription photos go with the conversation (`RETENTION_PHARMACY_CHAT_DAYS`). A deleted account
cancels its waiting invoices.

## Calls

| Call | For |
|---|---|
| `POST /api/pharmacy-chats/:id/invoices` | the pharmacy: send (`replacesId` corrects one) |
| `GET /api/pharmacy-invoices`, `GET /api/pharmacy-invoices/:id` | both sides, their own |
| `GET /api/pharmacy-invoices/number/:number` | the customer |
| `POST /api/pharmacy-invoices/:id/cancel` | the pharmacy, while it waits |
| `PUT /api/cart/invoices/:id` | the customer: in or out of the cart |

## Screens

- Portal: «رسايل العملاء» (the card and «اعمل فاتورة»), «فواتير الروشتات», and the order board (tag «روشتة»).
- Customer app: the card in the conversation, the cart, and «شوف الأدوية» on the order.
- Rider app: nothing new; the line and the amount to pay the pharmacy.

## Known limits

- A real flow across the two apps was run only on this computer with synthetic data.
- The portal looks for prescription photos in the last 20 messages first; older ones are loaded with a button.
