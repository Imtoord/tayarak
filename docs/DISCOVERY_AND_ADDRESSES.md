# Search and saved addresses

Code: `apps/api/src/commerce/addresses.ts`, `apps/customer/lib/customer_search.dart`, `customer_addresses.dart`, `packages/tayarak_api/lib/discovery.dart`. Migration: `20261203005000_customer_addresses`. Tests: `apps/api/test/discovery.test.mjs`, `apps/customer/test/discovery_test.dart`.

## Search

`GET /api/catalog/search?regionId&q` returns up to 20 shops and 40 products of one region. It shows only what a customer could order now: approved, available, in stock, from an open shop, and never from a pharmacy.

The database function `tayarak_search_form` gives both sides of the comparison the same form, so «قهوه» finds «قهوة» and «اصليه» finds «أصلية». Names that start with the typed words come first, then the lower price. Wildcards are treated as normal letters.

There is no text index. The search reads the products of one region only. Measure again before a region passes about 50,000 products; a trigram index is the next step.

## Addresses

| Route | Result |
|---|---|
| `GET /api/customer/addresses` | own addresses, last used first, at most 10 |
| `POST`, `PATCH /:id` | label, details and a point. `PATCH` needs `expectedVersion` |
| `POST /:id/used` | puts it first next time |
| `DELETE /:id` | removes it, and leaves no copy in the stored answers of earlier requests |

- Only the customer reads their list. No staff route shows it.
- An order keeps its own copy of the address text, so editing or removing an address never changes an order. The Rider sees that text after accepting.
- The point is one of two demo points until a map provider is approved. No app reads GPS.
- If saved addresses cannot be read, checkout still works with the demo points.
