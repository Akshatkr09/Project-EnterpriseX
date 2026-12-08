# Assessment coverage

Every assessment is implemented in this repository and runnable from the documented setup. Test
counts refer to the current suite: **19 API integration tests, 8 web tests, 14 pytest tests**.

| # | Assessment | Implementation | Evidence |
| --- | --- | --- | --- |
| 01 | ERP frontend architecture | Next.js App Router workspace with shared layout, permission-aware navigation and pages for dashboard, vendors, POs, receipts, inventory, sales, invoices, payments, finance, approvals, reports, audit and integrations. TanStack Query, react-hook-form + zod, shared UI primitives. | `apps/web/src/app/(app)`, `apps/web/src/components`, `apps/web/src/lib`; `npm --prefix apps/web test`, `npm --prefix apps/web run build` |
| 02 | ERP backend architecture | Express modular routes/services for auth, vendors, items, P2P, O2C, inventory, invoices, payments, finance, approvals, reports, audit, integrations, webhooks, health. Server-side validation and consistent errors. | `apps/api/src/modules`, `apps/api/src/core`; `npm --prefix apps/api test` |
| 03 | Database design | 30-model Prisma schema: organizations, branches, warehouses, chart of accounts, journals, POs/lines, receipts/lines, signed stock ledger, SOs/invoices/payments, approvals, audit, idempotency keys, jobs, documents, webhooks. Decimal precision, unique document numbers, indexes, one migration. | `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations`, `docs/ARCHITECTURE.md` |
| 04 | Authorization | JWT access + rotating refresh cookie, bcrypt, RBAC matrix, organization/branch/warehouse scope, approval limits, segregation of duties, audit trail, 401/403 paths tested. | `apps/api/src/core/permissions.ts`, `src/core/authz.ts`, `src/middleware`, `tests/auth.test.ts` |
| 05 | Python finance processing | FastAPI service with Pydantic models for journal validation, configurable tax, reconciliation and deterministic CSV export; asyncpg read-only queries. | `apps/finance/app`, `apps/finance/tests`; `npm run test:finance` |
| 06 | FastAPI reporting | `/reports/summary`, `/financials`, `/inventory`, `/aging`, `/export/journal.csv` behind an internal token; Express proxies and maps failures to `503`. | `apps/finance/app/main.py`, `apps/api/src/modules/reports` |
| 07 | Cross-module workflow | P2P and O2C are transactional across documents, stock and ledger. Locks on document sequences and stock rows, over-receipt/over-payment rejection, three-way match, balanced journals. | `apps/api/src/modules/purchase-orders`, `goods-receipts`, `invoices`, `sales`, `payments`; `tests/p2p.test.ts`, `tests/o2c.test.ts` |
| 08 | Integrations | Idempotency keys, HMAC-SHA256 webhooks with replay dedupe, retryable job queue, notification outbox, vendor verification, document upload/download, accounting CSV import/export, timeouts to FastAPI. | `apps/api/src/modules/integrations`, `webhooks`, `tests/idempotency.test.ts`; Postman folder |
| 09 | Docker infrastructure | Multi-stage non-root images for API, web and finance; Compose with Postgres, Redis, health checks, dependency ordering, private finance network, named volumes, opt-in seed profile. | `apps/*/Dockerfile`, `docker-compose.yml`; `docker compose up -d --build` |
| 10 | Git and domain governance | Monorepo with module boundaries, meaningful commits, `CODEOWNERS` for auth/ledger/CI, `.env.example`, no secrets, docs for ownership and trade-offs. | `git log`, `.github/CODEOWNERS`, `docs/ARCHITECTURE.md`, `.gitignore` |
| 11 | CI/CD | GitHub Actions runs API typecheck + Postgres integration tests + OpenAPI drift check, web typecheck/tests/build, pytest, and builds all Docker images. Deployment path documented. | `.github/workflows/ci.yml`, `docs/DEPLOYMENT.md` |
| 12 | End-to-end testing | Supertest suites cover auth/RBAC, full P2P, full O2C with stock, idempotency and signed webhooks; Vitest covers formatting/auth helpers; pytest covers finance calculations; Postman collection exercises the live flow. | `apps/api/tests`, `apps/web/src/**/*.test.tsx`, `apps/finance/tests`, `postman/` |
| 13 | API documentation | OpenAPI 3.0.3 document published at `/api/v1/openapi.json`, Swagger UI at `/docs`, request/response schemas, error format, pagination, curl walkthrough, Postman collection with token capture. | `apps/api/openapi.json`, `src/core/openapi.ts`, `docs/API.md`, `postman/` |
| 14 | Deployment | Compose production guide, Nginx TLS reverse proxy, secret management, managed-Postgres option, controlled migrations, backups/restore, monitoring, rollback, security checklist. | `docs/DEPLOYMENT.md`, `deploy/nginx.conf`, `scripts/backup.sh`, `scripts/restore.sh` |
| 15 | Incident simulation | Read-only `/incidents/diagnostics` detects 10 failure classes (ledger imbalance, duplicate/mismatched invoices, negative and mis-valued stock, over-receipts, partial workflows, failed jobs, stale approvals). Runbook with drills for each incident and safe recovery. | `apps/api/src/modules/incidents`, `tests/incidents.test.ts`, `docs/INCIDENTS.md` |

## Suggested demonstration script

1. `docker compose up -d --build && docker compose --profile seed run --rm seed`
2. Sign in as `procurement@enterprisex.dev`, create a PO, submit it.
3. Sign in as `manager@enterprisex.dev`, approve it.
4. Sign in as `warehouse@enterprisex.dev`, receive it partially, then fully (show the 409 on
   over-receipt).
5. Sign in as `finance@enterprisex.dev`, create the vendor invoice, pay it, open Finance and
   Reports.
6. Sign in as `sales@enterprisex.dev`, create/confirm/invoice a sales order, then record payment.
7. Open Audit, Integrations (queue/retry a job) and the diagnostics endpoint.
8. Run `npm test`, `npm run test:finance`, `npm run build`; show the GitHub Actions run.

## Notes and honest limitations

- The finance service is intentionally read-only and reaches the same PostgreSQL database; it is
  a bounded analytics/validation service, not a second writer.
- External integrations are represented by a persisted job queue and a synthetic vendor API; no
  real courier, email or accounting provider is called. This is documented, not presented as a
  production third-party integration.
- There is no Playwright browser suite in this submission; API integration tests, React Testing
  Library, pytest, CI and the Postman collection provide the required evidence.
- Redis is used for rate limiting when available and degrades to in-process limits; the app stays
  usable if Redis is down.
