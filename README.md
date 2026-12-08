# EnterpriseX ERP

EnterpriseX is a working, full-stack ERP built for the 15-assessment project brief. It covers
procure-to-pay, order-to-cash, inventory, double-entry finance, approvals, reporting, audit and
integrations on a Next.js + Express + FastAPI + PostgreSQL + Redis stack.

> All business rules are enforced server-side. The UI is a client of the same public API that the
> Postman collection and the integration tests use.

## Stack at a glance

| Layer | Technology | Location |
| --- | --- | --- |
| Web workspace | Next.js 15 App Router, React 19, TypeScript, Tailwind, TanStack Query, react-hook-form + zod | `apps/web` |
| Core API | Express 4, TypeScript, Prisma 6, JWT access + rotating refresh cookie, RBAC | `apps/api` |
| Reporting / finance service | FastAPI, Pydantic, asyncpg, pytest | `apps/finance` |
| Database | PostgreSQL 16 (30 models, one initial migration) | `apps/api/prisma` |
| Cache / rate limiting | Redis 7 | `docker-compose.yml` |
| Delivery | Docker Compose, GitHub Actions, Dockerfiles per service | root |

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS| W[Next.js web :3100]
  W -->|REST + Bearer JWT| A[Express API :4000]
  A -->|reads/writes| P[(PostgreSQL :5432)]
  A -->|rate limits, cache| R[(Redis :6379)]
  A -->|internal token| F[FastAPI reports :8000]
  F -->|read-only SQL| P
  A -->|jobs, documents| S[(storage volume)]
```

- The Express API is the **only writer** of the domain database.
- The FastAPI service is read-only against PostgreSQL and is never published to the host in
  Compose; the API calls it on the private network with `x-internal-token`.
- JWTs carry `sub`, `role`, `organizationId`, branch/warehouse scope and permission list. The web
  app keeps the short-lived access token in `localStorage` and refreshes through an httpOnly,
  rotating `ex_refresh` cookie.
- Every write produces an audit record; document numbers come from a locked `DocumentSequence`.

Deeper design notes: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Assessment-by-assessment
mapping: [`docs/ASSESSMENTS.md`](docs/ASSESSMENTS.md).

## Quick start with Docker (recommended)

Prerequisites: Docker Desktop / Docker Engine with Compose v2.

```bash
cp .env.example .env          # then edit secrets for anything non-local
docker compose up -d --build  # db, redis, finance, api, web
docker compose --profile seed run --rm seed
```

Open <http://127.0.0.1:3100> and sign in with a demo account (password `Password123!`):

| Email | Role | Approval limit |
| --- | --- | --- |
| `admin@enterprisex.dev` | ADMIN | 10,000,000 |
| `manager@enterprisex.dev` | MANAGER | 500,000 |
| `finance@enterprisex.dev` | FINANCE | 1,000,000 |
| `procurement@enterprisex.dev` | PROCUREMENT | — |
| `warehouse@enterprisex.dev` | WAREHOUSE | — |
| `sales@enterprisex.dev` | SALES | — |

Endpoints once the stack is up:

- Web: <http://127.0.0.1:3100>
- API: <http://127.0.0.1:4000>
- Swagger UI: <http://127.0.0.1:4000/docs> (spec at `/api/v1/openapi.json`)
- Health: `/health/live`, `/health/ready`; Prometheus text at `/metrics`

The demo seed intentionally leaves one failed email job so you can demonstrate the retry flow and
the incident diagnostics (`GET /api/v1/incidents/diagnostics`).

## Local development (without containers for the apps)

Prerequisites: Node.js 22+, Python 3.12+, Docker (for Postgres and Redis only).

```bash
cp .env.example .env
docker compose up -d db redis

npm run install:all
npm run db:migrate
npm run db:seed

npm run dev:api        # terminal 1, :4000
npm run dev:finance    # terminal 2, :8005
npm run dev:web        # terminal 3, :3100
```

The API reads `apps/api/.env` first, then the repository root `.env`. The FastAPI service reads
`apps/finance/.env`, then the root `.env`. See [`.env.example`](.env.example) for every variable.

### Tests

```bash
npm --prefix apps/api test        # 16 integration tests (real Postgres, supertest)
npm --prefix apps/web test        # 8 component/unit tests
npm run test:finance              # 14 pytest tests
npm run build                     # API tsc + Next.js production build
```

The API suite uses a dedicated `enterprisex_test` database, truncates it once per run, then
exercises auth, RBAC, P2P, O2C, stock, idempotency, HMAC webhooks and replay protection.
Prepare it once:

```bash
docker compose up -d db
docker compose exec -T db createdb -U enterprisex enterprisex_test
cd apps/api

# bash
DATABASE_URL=postgresql://enterprisex:enterprisex@127.0.0.1:5450/enterprisex_test?schema=public \
  npx prisma db push --force-reset

# PowerShell
$env:DATABASE_URL="postgresql://enterprisex:enterprisex@127.0.0.1:5450/enterprisex_test?schema=public"
npx prisma db push --force-reset
```

Never point the test suite at the development database — it truncates every table it finds.

## Business behaviour worth knowing

- **Procure to pay:** draft → `PENDING_APPROVAL` → `APPROVED` → receipts → `PARTIALLY_RECEIVED` →
  `RECEIVED`. Receipts lock the PO rows, reject over-receipt with `409 CONFLICT`, update stock and
  post DR Inventory / CR GRNI. Vendor invoices must pass a three-way match (ordered, received,
  invoiced) before posting.
- **Order to cash:** draft → confirm (reserves/consumes stock and posts COGS at moving-average
  cost) → invoice (DR AR / CR Revenue / CR Tax). Payments cannot exceed the invoice balance.
- **Finance:** every journal must balance to the cent; closed fiscal periods reject postings;
  manual entries are validated by both the Express API and FastAPI's `validate-journal` endpoint.
- **Approvals:** limits, branch/warehouse scope and segregation of duties are enforced. You cannot
  approve your own request; a `MANAGER` above 500,000 must escalate to `FINANCE`/`ADMIN`.
- **Idempotency:** `Idempotency-Key` on document creation and payments replays the original
  response instead of creating duplicates.
- **Integrations:** background job queue with retries, outbound notification outbox, vendor
  verification, document storage with downloads, accounting CSV export/import, and an HMAC-SHA256
  signed payment webhook that is deduplicated by `eventId`.

## Repository layout

```
apps/
  api/       Express + Prisma + tests + openapi.json + Dockerfile
  web/       Next.js App Router workspace + vitest
  finance/   FastAPI reporting service + pytest + Dockerfile
docs/        architecture, API, deployment, assessments
postman/     importable collection with token/id capture scripts
scripts/     backup.sh, restore.sh
.github/     CI workflow and CODEOWNERS
docker-compose.yml
Makefile
```

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — modules, data model, auth, ledger rules, trade-offs.
- [`docs/API.md`](docs/API.md) — auth flow, endpoint reference, error format, pagination.
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — Compose on a VPS, managed Postgres, TLS, secrets,
  migrations, backups, monitoring, rollback.
- [`docs/VERCEL.md`](docs/VERCEL.md) — deploy the frontend on Vercel with the API on Render, plus
  Neon PostgreSQL and Upstash Redis (free-tier friendly).
- [`docs/INCIDENTS.md`](docs/INCIDENTS.md) — diagnostics endpoint, incident drills and recovery.
- [`docs/ASSESSMENTS.md`](docs/ASSESSMENTS.md) — the 15 assessments and where each is implemented.
- [`postman/EnterpriseX.postman_collection.json`](postman/EnterpriseX.postman_collection.json) —
  import into Postman, run **Auth → Login**, then **System → Reference data**.

## Security notes

- Passwords are bcrypt-hashed (cost 12); refresh tokens are stored only as SHA-256 hashes and
  rotated on every refresh; logout revokes the stored token.
- Helmet, strict CORS allow-list, JSON body limit, per-request id, rate limiting through Redis,
  generic error payloads with a request id, and no stack traces in responses.
- Containers run as non-root with `no-new-privileges`; the finance container is read-only except
  for Python's tmp.
- Never commit `.env`. Rotate `JWT_*`, `FINANCE_SERVICE_TOKEN` and `WEBHOOK_SECRET` for production.

## License

Private assessment project. All rights reserved.
