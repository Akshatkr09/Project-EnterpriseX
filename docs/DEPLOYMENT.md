# Deployment guide

This guide covers a reproducible local stack, a single-host production deployment with Docker
Compose, and a managed-database variant. Commands assume Linux; the same stack runs on Windows
with Docker Desktop (use PowerShell equivalents for the shell snippets).

## 0. What gets deployed

| Container | Image | Published | Writes |
| --- | --- | --- | --- |
| `web` | `apps/web/Dockerfile` (Next.js standalone output) | `3100` (behind Nginx in prod) | — |
| `api` | `apps/api/Dockerfile` (Express, Prisma migrations at boot) | `4000` (behind Nginx in prod) | PostgreSQL, storage volume |
| `finance` | `apps/finance/Dockerfile` (FastAPI/uvicorn) | **not published** | — (read-only DB) |
| `db` | `postgres:16-alpine` | `5450` locally; keep private in prod | — |
| `redis` | `redis:7-alpine` | `6395` locally; keep private in prod | — |

The API and finance containers share a private Compose network. In production, bind only Nginx to
the internet and point `NEXT_PUBLIC_API_URL` at the public HTTPS origin.

> Deploying the frontend to **Vercel** instead of this Compose web container? The Express API,
> FastAPI service, PostgreSQL, Redis and the background worker are long-running processes that
> cannot run on Vercel. See [`VERCEL.md`](VERCEL.md) for the supported split: Vercel (web) +
> Render (api, finance) + Neon (PostgreSQL) + Upstash (Redis).

## 1. Configuration

Copy the template and replace every placeholder:

```bash
cp .env.example .env
chmod 600 .env
```

Generate secrets:

```bash
node -e "console.log('JWT_ACCESS_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"
node -e "console.log('JWT_REFRESH_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"
node -e "console.log('FINANCE_SERVICE_TOKEN=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('WEBHOOK_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
```

Production values that differ from local:

| Variable | Production value | Why |
| --- | --- | --- |
| `NODE_ENV` | `production` | Safe errors, no dev middleware |
| `APP_URL` | `https://app.example.com` | Links, cookies, CORS |
| `API_PORT` / `WEB_PORT` | `4000` / `3100` behind Nginx | Only Nginx is public |
| `DATABASE_URL` | managed or private DB host | Never expose Postgres |
| `REDIS_URL` | private Redis host | Rate limits are per-instance otherwise |
| `JWT_*`, `FINANCE_SERVICE_TOKEN`, `WEBHOOK_SECRET` | fresh random values | Never reuse demo secrets |
| `COOKIE_SECURE` | `true` | Refresh cookie only over HTTPS |
| `CORS_ORIGINS` | `https://app.example.com` | Exact allow-list, comma separated |
| `FINANCE_SERVICE_URL` | `http://finance:8000` | Private Compose DNS name |
| `NEXT_PUBLIC_API_URL` | `https://app.example.com/api/v1` | **Build-time** value baked into the browser bundle |

> `NEXT_PUBLIC_*` values are compiled into the Next.js client bundle. Changing the domain requires
> rebuilding the `web` image, not just restarting the container.

## 2. Local / staging stack

```bash
docker compose up -d --build
docker compose --profile seed run --rm seed     # demo users and data
docker compose ps
curl -fsS http://localhost:4000/health/ready
curl -fsS http://localhost:3100/login >/dev/null && echo web-ok
```

Migrations run automatically in the API container (`prisma migrate deploy`) before the server
starts. The seed service is opt-in so production never receives demo data by accident.

Logs and lifecycle:

```bash
docker compose logs -f api finance web
docker compose down            # keep volumes
docker compose down -v         # destroy database and redis data
```

## 3. Single VPS deployment (Ubuntu 24.04)

### 3.1 Host preparation

```bash
sudo apt update && sudo apt install -y ca-certificates curl gnupg nginx certbot python3-certbot-nginx
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER" && newgrp docker
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
```

### 3.2 Application checkout

```bash
sudo mkdir -p /srv/enterprisex && sudo chown "$USER":"$USER" /srv/enterprisex
git clone https://github.com/Akshatkr09/Project-EnterpriseX.git /srv/enterprisex
cd /srv/enterprisex
cp .env.example .env
# edit .env as described in section 1
```

### 3.3 Build and start

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail=50 api
```

If this is a brand-new database and you want the demo data, run the seed once. For a real
deployment, instead create the first admin through a controlled migration/console and skip the
seed:

```bash
# demo only
docker compose --profile seed run --rm seed
```

### 3.4 Nginx and TLS

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/enterprisex.conf
sudo sed -i 's/app.example.com/app.yourdomain.com/g' /etc/nginx/sites-available/enterprisex.conf
sudo ln -s /etc/nginx/sites-available/enterprisex.conf /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
```

Issue the certificate (port 80 must be reachable):

```bash
sudo mkdir -p /var/www/certbot
sudo certbot --nginx -d app.yourdomain.com --redirect
sudo systemctl reload nginx
```

Certbot installs a renewal timer; verify with `sudo certbot renew --dry-run`.

### 3.5 Verify

```bash
curl -fsS https://app.yourdomain.com/health/ready
curl -fsS -o /dev/null -w '%{http_code}\n' https://app.yourdomain.com/login
curl -fsS -o /dev/null -w '%{http_code}\n' https://app.yourdomain.com/docs
```

Sign in at `https://app.yourdomain.com` with the admin account. Change the demo password
immediately, or disable demo users if you skipped the seed.

## 4. Managed PostgreSQL variant

1. Provision PostgreSQL 16 with a private network/VPC endpoint and automated backups.
2. Set `DATABASE_URL` (and `FINANCE_DATABASE_URL`) to the managed host with `sslmode=require`.
3. Remove or override the `db` service when deploying; the API only needs the connection string.
4. Run migrations as a one-off, controlled job before rolling the API:

   ```bash
   docker compose run --rm api npx prisma migrate deploy
   ```

5. Run at least two API replicas behind a load balancer. Keep one replica during migrations; the
   single initial migration is backward compatible with this rollout.

For Compose this means keeping `db` for local use and using a separate
`docker-compose.prod.yml` override that sets the external URLs and omits the `db` port mapping.

## 5. Migrations and rollback

- Migrations are checked into `apps/api/prisma/migrations` and applied with
  `prisma migrate deploy` (never `migrate dev` in production).
- The API container runs migrations at boot. For zero-surprise deploys, take a backup first, run
  the migration job, then roll the API.
- Rollback plan: keep the previous image tag, restore the pre-deploy backup if a migration is
  destructive, and redeploy the previous tag. Schema changes in this project are additive, so an
  application rollback alone is normally enough.
- Never edit an applied migration. Add a new one.

```bash
# controlled migration + deploy
./scripts/backup.sh
docker compose build api
docker compose run --rm api npx prisma migrate deploy
docker compose up -d api web
```

## 6. Backups and restore

```bash
./scripts/backup.sh                  # -> ./backups/enterprisex-<UTC>.sql.gz
gzip -t backups/enterprisex-*.sql.gz # integrity check
```

Nightly cron on the host (02:30 UTC), with 14-day retention:

```cron
30 2 * * * cd /srv/enterprisex && ./scripts/backup.sh >> /var/log/enterprisex-backup.log 2>&1
0 3 * * * find /srv/enterprisex/backups -name '*.sql.gz' -mtime +14 -delete
```

Copy backups off-host (object storage, `restic`, or your provider's snapshot feature). Test a
restore quarterly:

```bash
docker compose stop api
./scripts/restore.sh backups/enterprisex-20261207T023000Z.sql.gz
docker compose start api
curl -fsS http://localhost:4000/health/ready
```

The storage volume (`api-storage`) holds uploaded documents; back it up with
`docker run --rm -v enterprisex_api-storage:/data -v "$PWD/backups:/backup" alpine tar czf /backup/storage.tgz -C /data .`.

## 7. Monitoring and operations

- **Health:** `/health/live` (process), `/health/ready` (database), plus per-container
  `HEALTHCHECK` and Compose dependency conditions.
- **Metrics:** `/metrics` exposes Prometheus text (request count, latency histogram, process
  metrics). Scrape it from Prometheus/Grafana Agent and alert on 5xx rate, p95 latency, readiness
  failures and container restarts.
- **Logs:** structured JSON on stdout with `requestId`, method, path, status, duration. Ship with
  the Docker `json-file` driver, Loki, or your provider's log agent. Never log request bodies.
- **Uptime:** probe `https://app.example.com/health/ready` every minute from an external monitor.
- **Disk:** alert at 80% — Postgres WAL, backups and document storage are the usual growth.
- **Redis:** monitoring is optional; the API degrades to in-process rate limiting if Redis is
  unavailable.

Useful commands:

```bash
docker compose ps
docker stats --no-stream
docker compose logs --since=1h api | grep '"level":"error"'
```

## 8. CI/CD

`.github/workflows/ci.yml` runs on every push and pull request:

1. **API:** PostgreSQL service, Prisma generate/push, `tsc --noEmit`, 16 integration tests, and a
   check that `openapi.json` matches the source contract.
2. **Web:** `tsc --noEmit`, Vitest, production `next build`.
3. **Finance:** pytest.
4. **Docker:** builds all three images to catch Dockerfile regressions.

To add continuous deployment, push tagged images to a registry and run on the host:

```bash
docker compose pull
docker compose up -d --no-build
```

Store registry credentials and the SSH key in GitHub Actions secrets. Keep migrations as an
explicit step (`docker compose run --rm api npx prisma migrate deploy`) before `up -d`.

## 9. Security checklist

- [ ] Fresh random JWT, internal-service and webhook secrets; `.env` mode `600`, never committed.
- [ ] `COOKIE_SECURE=true`, HTTPS only, HSTS enabled at Nginx.
- [ ] `CORS_ORIGINS` lists only the real web origin.
- [ ] Postgres and Redis ports not reachable from the internet (`ufw`/security group).
- [ ] Demo users removed or passwords rotated after the first login.
- [ ] Backups encrypted at rest and copied off-host; restore rehearsed.
- [ ] Rate limit on `/api/v1/auth/login` (Nginx `limit_req` plus API-level Redis limiting).
- [ ] Log aggregation excludes secrets and request bodies.
- [ ] Dependency updates reviewed; `npm audit`/`pip-audit` run periodically.

## 10. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| API restarts at boot | `DATABASE_URL` wrong or DB not ready | `docker compose logs db api`; readiness condition waits, but the URL must be valid |
| `503` on reports | finance container unhealthy or token mismatch | check `FINANCE_SERVICE_URL`, `FINANCE_SERVICE_TOKEN` on both services |
| Browser calls `localhost:4000` in production | `NEXT_PUBLIC_API_URL` was not set at build time | rebuild the web image with the public URL |
| Login succeeds but every call is `401` | clock skew or expired access token | verify host time; the web client refreshes automatically |
| CORS error | origin missing from `CORS_ORIGINS` | add the exact scheme + host, restart API |
| `P1001` from Prisma | wrong host/port from inside a container | use the service name (`db`) not `localhost` |
| Uploads fail | body limit or volume permissions | Nginx `client_max_body_size`, `api-storage` ownership |
