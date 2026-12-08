# EnterpriseX architecture

## 1. Service boundaries

EnterpriseX is a modular monolith for the transactional core plus one separate analytics service.
That split keeps consistency where it matters (purchasing, sales, stock and the ledger share one
PostgreSQL transaction) while still demonstrating a polyglot, department-owned service.

| Service | Owns | Never does |
| --- | --- | --- |
| `apps/web` | Presentation, form validation, query caching, permission-aware navigation | Trust client-side authorization, write directly to the DB |
| `apps/api` | Authentication, RBAC, all domain writes, transactions, audit, jobs | Run analytical SQL on the hot path |
| `apps/finance` | Read-only reporting, journal validation, tax and reconciliation calculations | Write domain tables |
| PostgreSQL | System of record | — |
| Redis | Rate limiting and short-lived cross-instance state | Serve as system of record |

The API calls FastAPI with `x-internal-token`. In Compose, `finance` has no published port, so it
is reachable only on the private network.

## 2. Code organisation (API)

```
src/
  app.ts                 express wiring, middleware order, route mounting
  server.ts              graceful shutdown, signal handling
  core/                  config, db, redis, jwt, rbac, money, ids, idempotency,
                         audit, metrics, errors, OpenAPI document
  middleware/            authenticate, request context, RBAC guard, validation
  modules/
    auth/                login, refresh rotation, logout, me, change password
    meta/                reference data for forms
    vendors/ items/      master data
    purchase-orders/     P2P documents + approval decisions
    goods-receipts/      receiving, stock and GRNI posting
    inventory/           balances, movements, adjustments
    sales/               O2C orders, confirmation, COGS, invoicing
    invoices/            vendor three-way match, sales invoices, AR/AP
    payments/            application to invoices, allocation checks
    finance/             chart of accounts, journals, fiscal periods
    approvals/           approval queue and decisions
    reports/             proxy to FastAPI with auth and error mapping
    dashboard/ audit/    executive KPIs and append-only trail
    integrations/        jobs, notifications, vendor verification, documents
    webhooks/            HMAC verification and replay protection
    mock/                deterministic synthetic vendor for integration demos
    health/              liveness, readiness, Prometheus metrics
```

Each module has `*.routes.ts` (HTTP), `*.service.ts` (business rules), and schema definitions.
Routes never touch Prisma directly; services never read `req`/`res`.

## 3. Data model

30 Prisma models in `apps/api/prisma/schema.prisma`.

```mermaid
erDiagram
  Organization ||--o{ Branch : has
  Organization ||--o{ Department : has
  Organization ||--o{ User : employs
  Organization ||--o{ Account : owns
  Organization ||--o{ Vendor : owns
  Organization ||--o{ Item : owns
  Branch ||--o{ Warehouse : contains
  Warehouse ||--o{ PurchaseOrder : receives
  Vendor ||--o{ PurchaseOrder : fulfils
  PurchaseOrder ||--|{ PurchaseOrderLine : has
  PurchaseOrder ||--o{ GoodsReceipt : received_by
  GoodsReceipt ||--|{ GoodsReceiptLine : has
  PurchaseOrder ||--o{ VendorInvoice : billed_by
  VendorInvoice ||--o{ Payment : settled_by
  Item ||--o{ StockMovement : moves
  SalesOrder ||--|{ SalesOrderLine : has
  SalesOrder ||--o| SalesInvoice : invoices
  SalesInvoice ||--o{ Payment : settled_by
  JournalEntry ||--|{ JournalLine : contains
  Account ||--o{ JournalLine : posted_to
  User ||--o{ Approval : requests
  User ||--o{ AuditLog : acts
```

Key invariants:

- Every domain row carries `organizationId`; branch/warehouse-scoped users are additionally
  filtered in queries.
- Amounts are `Decimal(18,2)`; quantities are `Decimal(18,3)`. Prisma serialises decimals as
  strings, and the web formats them numerically only at the edge.
- `DocumentSequence` rows are locked with `SELECT ... FOR UPDATE` while allocating numbers, so
  concurrent creates cannot duplicate `PO-2026-00001`.
- `StockMovement` is the signed, append-only stock ledger. `InventoryBalance` is derived from it;
  there is no mutable "quantity on hand" column to drift.
- `JournalEntry` must satisfy `sum(debit) = sum(credit)` and is immutable once posted. Reversal is
  a new entry.
- `AuditLog` is append-only and stores actor, action, entity, before/after payload and request id.

## 4. Ledger postings

| Event | Debit | Credit |
| --- | --- | --- |
| Goods receipt | 1200 Inventory | 2100 GRNI |
| Vendor invoice | 2100 GRNI (subtotal), 1310 Input tax | 2000 Accounts payable (total) |
| Vendor invoice price variance | 5200 Variance | 2000 AP / 2100 GRNI adjustment |
| Vendor payment | 2000 AP | 1010 Bank |
| Sales confirmation | 5000 COGS | 1200 Inventory |
| Sales invoice | 1100 AR | 4000 Revenue (subtotal), 2200 Tax |
| Customer receipt | 1010 Bank | 1100 AR |
| Positive stock adjustment | 1200 Inventory | 5300 Adjustment |
| Negative stock adjustment | 5300 Adjustment | 1200 Inventory |

Moving-average cost is recalculated on every inbound movement; outbound movements use the current
average, which is why COGS is computed inside the confirmation transaction.

## 5. Authentication and authorization

1. `POST /auth/login` verifies a bcrypt hash and issues a 15-minute JWT plus a 7-day refresh token.
2. The refresh token is sent as an httpOnly, SameSite=Lax cookie scoped to `/api/v1/auth`. Only its
   SHA-256 hash is stored in `RefreshToken`.
3. `POST /auth/refresh` verifies the cookie, checks the stored hash, revokes the old row and issues
   a new pair (rotation). Reuse of a revoked token fails.
4. The web stores the access token in `localStorage`, attaches it as `Bearer`, and retries once
   after a successful refresh.
5. Authorization is two-layered: role permissions (`core/permissions.ts`) and record scope
   (organization, branch, warehouse). Sensitive actions add policies:
   - segregation of duties: requester ≠ approver;
   - approval limits by role;
   - only `FINANCE`/`ADMIN` may post journals and payments;
   - `WAREHOUSE` users see only their warehouse.

Permission lists are embedded in the token for fast checks, but the API re-reads the user on
sensitive paths so role changes take effect at the next request.

## 6. Idempotency, webhooks and jobs

- `Idempotency-Key` is optional. The first request stores a hash of the key plus the response;
  a replay returns the stored body with `Idempotent-Replay: true`. Concurrent duplicates are
  rejected by a unique constraint.
- Provider webhooks are verified against `WEBHOOK_SECRET` using the raw body and
  `x-webhook-signature: sha256=<hex>`, compared in constant time. `WebhookEvent.eventId` is unique,
  so retries return `{ received: true, duplicate: true }` without double-posting.
- Background work uses a `Job` table with type/status/attempts and a retry endpoint. This keeps the
  assessment self-contained (no external queue) while remaining restart-safe.

## 7. Failure handling

- Zod validates every body, query and param; Pydantic validates the finance service.
- Domain conflicts are `409` (over-receipt, unbalanced journal, closed period, over-payment).
- Unauthorized is `401`; permission or scope denial is `403`; missing entities are `404`.
- Errors have one shape: `{ error: { code, message, details? }, requestId }`.
- The error handler logs request id, route, status and a safe message, never SQL or stack traces.
- Readiness fails with `503` when PostgreSQL is unreachable; liveness stays green.
- Redis is optional at runtime: rate limiting degrades to in-process counters if the connection is
  unavailable, so a cache outage does not stop invoicing.

## 8. Trade-offs and deliberate scope

- **Modular monolith over microservices:** the ledger, stock and documents must commit atomically.
  Splitting them would add sagas and eventual consistency for no assessment benefit.
- **Prisma over raw SQL:** type-safe migrations and reads; the few lock-sensitive paths use
  `$queryRaw`/`FOR UPDATE` where correctness requires it.
- **FastAPI reads the same database:** avoids duplicating an API contract for reports. It is
  read-only by convention and by a token boundary.
- **Demo seed in TypeScript:** reuses the real services (`createVendorInvoice`, receiving) so the
  seeded data exercises the same code path as production.
- **No external mail/queue provider:** jobs and notifications are persisted and retried; a real
  deployment can swap the worker loop for SQS/SendGrid without changing the API.
