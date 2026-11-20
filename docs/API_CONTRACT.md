# Proposed HTTP API contracts (not yet implemented unless noted)

## Implemented
- `GET /api/health` -> `{ "status":"ok", "service":"tayarak-api" }` (process liveness only)

## To implement gradually
- `GET /api/regions`, `GET /api/vendors?regionId=...`, `GET /api/vendors/:id/products`
- `POST /api/quotes` (body: destination + vendor product selections + vehicle type; backend computes road distance; NEVER accept untrusted quote amount/distance)
- `POST /api/orders` (idempotency key, server-side price snapshot, returns MasterOrder + vendor suborders)
- `POST /api/orders/:id/cancellation-requests` (full order, allowed any time, async resolution)
- `GET /api/orders/:id` (role-based ownership)
- `POST /api/vendor-orders/:id/accept`, `POST /api/vendor-orders/:id/ready`
- `POST /api/delivery-trips/:id/merchant-payments` (merchant acknowledgment)
- `POST /api/returns/:id/vendor-accept`, `POST /api/returns/:id/refunds` (finance authorization and proof)
- `PATCH /api/admin/riders/:id/status`, `GET /api/admin/riders/:id/summary`
- `GET /api/admin/riders/:id/settlements`, `POST /api/admin/settlements/:id/record-payment`

All mutations need authentication/authorization, validation, audit, concurrency handling, and idempotency. Exact DTO shapes and status codes should be added in the phase that implements each endpoint.
