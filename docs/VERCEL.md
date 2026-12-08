# Deploying EnterpriseX with Vercel

Vercel hosts **only the Next.js frontend**. The Express API, FastAPI service, PostgreSQL and Redis
are long-running/persistent processes and cannot run on Vercel as this repository is written.
The recommended deployment is:

```
Browser
  │
  ├── Vercel ................ apps/web (Next.js, HTTPS, global CDN)
  │
  ├── Render ................ apps/api (Express + Prisma, Docker)
  │        │
  │        └── Render ....... apps/finance (FastAPI)
  │
  ├── Neon .................. PostgreSQL (system of record)
  └── Upstash ............... Redis (rate limiting; optional)
```

This guide uses **Vercel + Render + Neon + Upstash**. All four have free tiers suitable for a
college demo; the two Render services can sleep when idle.

> If an evaluator insists that everything run on Vercel, that requires rewriting the Express API
> into Vercel functions, replacing the background worker, moving FastAPI to a separate host anyway
> and adding a connection pooler. That is a different application architecture, not a deployment
> setting, so it is not recommended for this project.

## 0. Prerequisites

- GitHub repository pushed: `https://github.com/Akshatkr09/Project-EnterpriseX`
- Accounts: [Vercel](https://vercel.com), [Render](https://render.com), [Neon](https://neon.tech),
  [Upstash](https://upstash.com) (optional)
- Node.js 22 locally for migrations and the optional seed
- The repository includes the deployment fixes used below:
  - the API honours Render's `PORT`
  - `COOKIE_SAME_SITE` supports `none` for cross-site cookies
  - `CORS_ORIGINS` supports wildcard hosts such as `https://*.vercel.app`

## 1. Create the PostgreSQL database (Neon)

1. Sign in to Neon and **Create project**.
2. Choose a region close to your Render region (for example `Singapore` or `Frankfurt`).
3. Copy the **connection string**. It looks like:
   ```text
   postgresql://neondb_owner:password@ep-cool-name-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```
4. Use the **direct** host (without `-pooler`) for the API, because Prisma runs as a long-lived
   process and also applies migrations at startup.
5. Keep this value as `DATABASE_URL` for the next steps.

Create a dedicated database if you prefer:

```sql
CREATE DATABASE enterprisex;
```

Also use the **direct** URL for `FINANCE_DATABASE_URL`. The finance service is read-only, but it
uses `asyncpg` with prepared statements, which are not safe through a transaction-mode pooler.
For a stronger setup, create a read-only PostgreSQL role for the finance service.

## 2. Create Redis (Upstash, optional)

Redis is optional: the API degrades to in-process rate limiting if it is unavailable. To enable it:

1. Upstash → **Create Database** → choose a region close to Render.
2. Copy the **TLS connection URL**:
   ```text
   rediss://default:password@your-db.upstash.io:6379
   ```
3. Keep it as `REDIS_URL`. Use `rediss://` (TLS), not `redis://`.

## 3. Deploy the FastAPI finance service (Render)

Deploy finance first so the API can be pointed at its URL.

1. Render Dashboard → **New +** → **Web Service**.
2. Connect the GitHub repository.
3. Configure:

   | Setting | Value |
   | --- | --- |
   | Name | `enterprisex-finance` |
   | Region | same region you plan for the API |
   | Branch | `main` |
   | Root Directory | `apps/finance` |
   | Runtime | `Python 3` |
   | Build Command | `pip install -r requirements.txt` |
   | Start Command | `uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
   | Health Check Path | `/health/ready` |
   | Instance Type | Free (demo) or Starter |

4. Add environment variables:

   | Key | Value |
   | --- | --- |
   | `PYTHON_VERSION` | `3.12.8` (Render defaults to 3.14, which has no pydantic-core wheel) |
   | `FINANCE_DATABASE_URL` | your Neon **direct** connection string |
   | `FINANCE_SERVICE_TOKEN` | a long random secret (save it; the API needs the same value) |

   The repository also contains a `.python-version` file so new services pick Python 3.12
   automatically. If the build log says `Using Python version 3.14.x`, the env var is missing or the
   service was created before the file was pushed — set it manually and redeploy.

   Optional: `FINANCE_DATABASE_SSL` overrides TLS detection (`require`, `verify-full`, `disable`).
   Leave it unset for normal Neon/Render use.

   Generate the token locally:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

5. **Create Web Service** and wait for the deploy.
6. Copy the **real** service URL from the top of the Render service page. It is not always the name
   you typed — if the name is taken Render appends a suffix, e.g.
   `https://enterprisex-finance-a1b2.onrender.com`. The `YOUR-FINANCE-SERVICE` placeholders below
   must be replaced with that exact URL.
7. Verify:
   ```bash
   curl https://YOUR-FINANCE-SERVICE.onrender.com/health/live
   curl https://YOUR-FINANCE-SERVICE.onrender.com/health/ready
   ```
   Both should return `200` / `status: ok`.

The data endpoints require `x-internal-token`; without it they return `401`, which is expected.

> Optional hardening: use a Render **Private Service** instead of a public web service and set
> `FINANCE_SERVICE_URL=http://enterprisex-finance:10000` from the API. The token still protects the
> service either way.

## 4. Deploy the Express API (Render, Docker)

1. Render Dashboard → **New +** → **Web Service**.
2. Connect the same repository and configure:

   | Setting | Value |
   | --- | --- |
   | Name | `enterprisex-api` |
   | Region | same as finance |
   | Branch | `main` |
   | Root Directory | `apps/api` |
   | Runtime | **Docker** |
   | Dockerfile Path | `Dockerfile` |
   | Health Check Path | `/health/ready` |
   | Instance Type | Free (demo) or Starter |

   The image runs `prisma migrate deploy` at boot, then starts the server on Render's `PORT`.

3. Add environment variables:

   | Key | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `APP_NAME` | `EnterpriseX` |
   | `APP_URL` | `https://your-project.vercel.app` (update after step 6) |
   | `DATABASE_URL` | Neon direct connection string |
   | `REDIS_URL` | Upstash `rediss://...` URL, or leave empty |
   | `JWT_ACCESS_SECRET` | 48+ random hex characters |
   | `JWT_REFRESH_SECRET` | different 48+ random hex characters |
   | `ACCESS_TOKEN_TTL` | `15m` |
   | `REFRESH_TOKEN_TTL_DAYS` | `7` |
   | `COOKIE_SECURE` | `true` |
   | `COOKIE_SAME_SITE` | `none` for Vercel ↔ Render domains (see step 7) |
   | `CORS_ORIGINS` | `https://your-project.vercel.app,https://*.vercel.app` |
   | `FINANCE_SERVICE_URL` | `https://YOUR-FINANCE-SERVICE.onrender.com` |
   | `FINANCE_SERVICE_TOKEN` | exactly the finance service token |
   | `WEBHOOK_SECRET` | a random secret for provider webhooks |
   | `STORAGE_DIR` | `/tmp/storage` (ephemeral) |
   | `MOCK_VENDOR_API_URL` | `https://YOUR-API-SERVICE.onrender.com/api/v1/mock/vendor-api` |
   | `MOCK_EMAIL_MODE` | `console` |
    | `AUTO_SEED_DEMO` | `true` (default). Creates the demo data when the database has no users |

   Generate secrets:
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```

   `CORS_ORIGINS` accepts exact origins and `*` wildcards. `https://*.vercel.app` allows preview
   deployments; replace it with only your custom domain later if you prefer.

   The API also accepts this project's Vercel domains out of the box
   (`https://project-enterprise*.vercel.app`), so a preview deployment works even if you forget
   to update `CORS_ORIGINS`.

4. **Create Web Service**. When it is live, copy its **real** URL from the Render service page
   (for example `https://enterprisex-api-a1b2.onrender.com`). Use that value everywhere
   `YOUR-API-SERVICE` appears, including the Vercel environment variable in step 6.
   A URL that returns a plain `Not Found` page is not your service — the subdomain is unclaimed.
5. Wait for the first deploy. The log should show:
   ```text
   Prisma schema loaded ...
   Applying migration `20261207174116_init`
   EnterpriseX API listening
   ```
6. Verify:
   ```bash
   curl https://YOUR-API-SERVICE.onrender.com/health/live
   curl https://YOUR-API-SERVICE.onrender.com/health/ready
   ```

   Free Render services sleep after inactivity; the first request can take 30–60 seconds.

## 5. Demo data (seeded automatically)

The API image applies migrations at boot, then seeds the demo organization the first time it
starts against an empty database. A few seconds after `EnterpriseX API listening` the Render log
shows:

```text
Seed complete.
Demo users (password: Password123!):
```

That creates the demo org, 6 users, vendors, purchase/sales orders, invoices, payments, journal
entries and one intentionally failed email job.

Control it with `AUTO_SEED_DEMO` (default `true`); set it to `false` on a database that holds real
data. Once users exist the check is a single `count` query per boot.

Demo users (password `Password123!`):

`admin@`, `manager@`, `finance@`, `procurement@`, `warehouse@`, `sales@` + `enterprisex.dev`.

If you want to seed manually (the same code path), run from your machine against Neon:

```bash
cd apps/api
```

**bash / macOS / Linux:**

```bash
export DATABASE_URL="postgresql://...neon.tech/enterprisex?sslmode=require"
npx prisma migrate deploy
npx tsx prisma/seed.ts
```

**PowerShell (Windows):**

```powershell
$env:DATABASE_URL="postgresql://...neon.tech/enterprisex?sslmode=require"
npx prisma migrate deploy
npx tsx prisma/seed.ts
```

## 6. Deploy the frontend (Vercel)

1. Vercel Dashboard → **Add New** → **Project** → import the GitHub repository.
2. Configure:

   | Setting | Value |
   | --- | --- |
   | Project Name | `enterprisex` (or anything) |
   | Framework Preset | `Next.js` |
   | Root Directory | `apps/web` |
   | Build Command | `npm run build` (default) |
   | Install Command | `npm ci` (default `npm install` also works) |
   | Output Directory | `.next` (default) |
   | Node.js Version | 22.x |

3. Add an environment variable **before the first build**:

   | Key | Value |
   | --- | --- |
   | `NEXT_PUBLIC_API_URL` | `https://YOUR-API-SERVICE.onrender.com/api/v1` |

   `NEXT_PUBLIC_*` is compiled into the browser bundle. Changing it later requires a **redeploy**,
   not just a restart.

   The web build also has the Render API URL for this project baked in as a fallback
   (`apps/web/src/lib/api.ts`): if the variable is missing or still set to the old
   `enterprisex-api.onrender.com` placeholder, the production build uses
   `https://project-enterprisex-1.onrender.com/api/v1` instead of failing with
   "Unable to sign in. Is the API running?".

4. **Deploy**. Vercel gives you a URL like `https://enterprisex.vercel.app`.
5. Open the URL and sign in with a demo account.

If the first page loads but API calls fail, the API is still running without the Vercel URL in
`CORS_ORIGINS`, or the `NEXT_PUBLIC_API_URL` was changed without rebuilding. Fix the Render
environment variable and redeploy the Vercel project.

## 7. Cross-site cookies and CORS (required)

The web app is on `vercel.app` and the API is on `onrender.com`; these are different sites.

On the Render API service set:

```text
COOKIE_SECURE=true
COOKIE_SAME_SITE=none
CORS_ORIGINS=https://your-project.vercel.app,https://*.vercel.app
APP_URL=https://your-project.vercel.app
```

Then **Manual Deploy → Deploy latest commit** (or restart the service) so the new cookie settings
take effect.

Why this matters:

- `SameSite=Lax` cookies are not sent on cross-site `fetch`, so `/auth/refresh` would fail and users
  would be signed out after 15 minutes.
- `SameSite=None` requires `Secure`, therefore HTTPS. Both Render and Vercel provide HTTPS.
- Some browsers (notably Safari/ITP) block third-party cookies even with `SameSite=None`. For a
  production-grade setup, use custom domains on the same parent domain, for example
  `https://erp.example.com` (Vercel) and `https://api.erp.example.com` (Render). Then the API is
  same-site and `COOKIE_SAME_SITE=lax` works without third-party cookie restrictions.

### Custom domains (recommended for a real deployment)

1. **Vercel** → Project → Settings → Domains → add `erp.example.com`; create the shown
   `CNAME` record at your DNS provider.
2. **Render API** → Settings → Custom Domains → add `api.erp.example.com`; create the shown
   `CNAME` record.
3. Update Render environment variables:
   ```text
   APP_URL=https://erp.example.com
   CORS_ORIGINS=https://erp.example.com
   COOKIE_SAME_SITE=lax
   ```
4. Update Vercel:
   ```text
   NEXT_PUBLIC_API_URL=https://api.erp.example.com/api/v1
   ```
   and redeploy the frontend.
5. Update `MOCK_VENDOR_API_URL` to `https://api.erp.example.com/api/v1/mock/vendor-api`.

Both providers issue TLS certificates automatically.

## 8. Verify the deployment end to end

```bash
API=https://YOUR-API-SERVICE.onrender.com/api/v1
WEB=https://your-project.vercel.app

curl -fsS https://YOUR-API-SERVICE.onrender.com/health/ready
curl -fsS -o /dev/null -w '%{http_code}\n' "$WEB/login"

# Login and call a protected endpoint
TOKEN=$(curl -s -H 'Content-Type: application/json' \
  -d '{"email":"admin@enterprisex.dev","password":"Password123!"}' \
  "$API/auth/login" | jq -r .accessToken)

curl -s -H "Authorization: Bearer $TOKEN" "$API/dashboard" | head
curl -s -H "Authorization: Bearer $TOKEN" "$API/reports/summary" | head
curl -s -H "Authorization: Bearer $TOKEN" "$API/incidents/diagnostics" | head
```

In the browser:

1. Sign in.
2. Reload the page; you should stay signed in (the refresh cookie worked).
3. Open **Reports** — this proves Express reached FastAPI and FastAPI reached Neon.
4. Create a purchase order, submit, approve and receive it.
5. Create a sales order, confirm and invoice it.
6. Open **Audit** and **Integrations**.

If step 2 fails after 15 minutes, see the CORS/cookie section above.

## 9. Automatic deployments

- **Vercel** redeploys on every push to `main` by default.
- **Render** redeploys both services on every push to `main` by default.
- **GitHub Actions** (`.github/workflows/ci.yml`) runs the test suites and Docker builds on every
  push. It does not deploy; Render and Vercel do.

To avoid deploying a red build, enable **Auto-Deploy: After CI Checks Pass** in each Render service
(Settings → Build & Deploy). Keep Vercel's Git integration as-is.

## 10. Environment variable reference

### Render API

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | Neon direct URL with `sslmode=require` |
| `REDIS_URL` | no | Upstash `rediss://`; API works without it |
| `JWT_ACCESS_SECRET` | yes | 48+ random chars |
| `JWT_REFRESH_SECRET` | yes | different from access secret |
| `COOKIE_SECURE` | yes | `true` |
| `COOKIE_SAME_SITE` | yes | `none` for Vercel/Render domains, `lax` for same-site custom domains |
| `CORS_ORIGINS` | yes | comma-separated; `*` wildcard supported |
| `FINANCE_SERVICE_URL` | yes | finance public URL or private service URL |
| `FINANCE_SERVICE_TOKEN` | yes | same as finance service |
| `WEBHOOK_SECRET` | yes | HMAC secret for provider webhooks |
| `STORAGE_DIR` | no | writeable path; ephemeral on Render |
| `MOCK_VENDOR_API_URL` | no | URL of this API's own `/mock/vendor-api` |
| `APP_URL` | yes | Vercel production URL |

### Render finance

| Variable | Required | Notes |
| --- | --- | --- |
| `FINANCE_DATABASE_URL` | yes | Neon **direct** URL; read-only role recommended |
| `FINANCE_DATABASE_SSL` | no | `require` (default for remote), `verify-full`, or `disable` |
| `FINANCE_SERVICE_TOKEN` | yes | shared with the API |

### Vercel web

| Variable | Required | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | yes | `https://<api-host>/api/v1`, build-time |

## 11. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Browser CORS error | Vercel URL missing from `CORS_ORIGINS` | add the exact origin or `https://*.vercel.app`, restart API |
| Login says "Unable to sign in. Is the API running?" | API asleep, wrong host, or origin not allowed | wait 30–60 s and retry; open DevTools → Network to see the request URL; the current build never uses the old placeholder host |
| `*.onrender.com` returns a plain `Not Found` page | subdomain does not belong to a service (wrong name, deleted, or not created) | copy the URL from the Render dashboard; it may include a random suffix |
| Logged out after 15 minutes | refresh cookie blocked | `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=none`, HTTPS, redeploy |
| `401` on `/auth/refresh`, cookie absent | API and web on different sites with `Lax` | see above, or use custom domains under one parent |
| Vercel shows old API URL | `NEXT_PUBLIC_*` is baked at build | change env and redeploy |
| API 500 `P1001` | Neon URL/host wrong, or database paused | copy the direct URL again, resume Neon project |
| Reports return `503` | finance asleep/unhealthy or token mismatch | open finance `/health/ready`; compare tokens; wait for cold start |
| Finance returns `401` on reports | API token differs | set identical `FINANCE_SERVICE_TOKEN` on both services |
| `prisma migrate deploy` fails | wrong URL, or pooled URL used for migrations | use the direct Neon URL |
| Finance reports `SSL required` / cannot connect | pooled URL or TLS disabled | use the direct URL; set `FINANCE_DATABASE_SSL=require` |
| Finance logs prepared-statement errors | pooled PgBouncer connection | use the direct Neon URL (no `-pooler`) |
| First request takes ~1 minute | Render free instance sleeping | expected; use Starter for always-on |
| Build fails on `pydantic-core` / PyO3 with Python 3.14 | Render default Python has no matching wheel | set `PYTHON_VERSION=3.12.8`, redeploy |
| `FATAL: terminating connection due to administrator command` during `prisma migrate deploy` | Neon restarted/suspended the compute or the role password was reset mid-deploy | redeploy; migrations are transactional. If it repeats, run `prisma migrate deploy` manually against the direct URL |
| API logs `listening`, then receives `SIGTERM` | Render replaced/restarted the instance (deploy, env save, health check) | check the service's Events tab; set Health Check Path to `/health/ready`; confirm the service is **Live** |
| API works but login returns 401 | database has no demo data | redeploy the API (auto-seed runs at boot) or run `npx tsx prisma/seed.ts` against the Neon URL |
| Login still uses `enterprisex-api.onrender.com` | an old web build | the current web code ignores that placeholder; redeploy the web app, hard-reload |
| Render URL returns `Not Found` while the service looks deployed | service is a **Private Service** (no public URL), or you copied a different service name | create/use a **Web Service**; copy the URL shown on its dashboard page |
| Uploaded documents disappear | Render container filesystem is ephemeral | add a Render Disk (and fix ownership) or implement S3 storage |
| Login works but all data calls 403 | user lacks the permission for that module | use an appropriate demo role |
| Background job never runs | Render free service sleeps | expected; jobs run while the API is awake |

### Render Disk note

If you need uploaded documents to survive deploys, add a Render Disk (for example 1 GB) mounted at
`/app/storage` and set `STORAGE_DIR=/app/storage`. The API image runs as a non-root user, so if the
mount is not writable, use `/tmp/storage` for the demo or adapt the image entrypoint to `chown` the
mount before dropping privileges. The accounting/reporting features do not depend on the disk.

## 12. Cost and limitations

- **Vercel Hobby, Neon Free, Upstash Free** — $0 for a demo.
- **Render Free** — $0, services sleep when idle; not suitable for timed background jobs.
- **Render Starter** — about $7/month per service for always-on.
- The finance service is publicly reachable unless you use a Render Private Service, but every data
  endpoint requires the internal token.
- Background jobs run inside the API process on a timer. On free/sleeping instances they pause with
  the process; this is documented rather than hidden.
- There is no S3 integration; document uploads need a persistent disk or a future storage adapter.

## 13. Alternative: Railway instead of Render

Railway can host the same Docker images and provides PostgreSQL and Redis plugins:

1. Create a Railway project and add **PostgreSQL** and **Redis** plugins.
2. **New Service → GitHub repo**, set the root directory to `apps/api`, builder **Dockerfile**.
   Add the same environment variables; use the Railway `DATABASE_URL`/`REDIS_URL` references.
3. Add a second service for `apps/finance` using its Dockerfile. Railway injects `PORT`; the
   finance Dockerfile hardcodes `8000`, so set the start command to
   `uvicorn app.main:app --host 0.0.0.0 --port $PORT` or expose port `8000`.
4. Generate public domains for both services and continue from step 6 (Vercel) with the Railway API
   URL. Apply the same cookie/CORS rules.

Render is recommended here because its Docker + Python workflow and free tier are straightforward
for this repository.
