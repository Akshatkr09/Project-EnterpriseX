# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
WORKDIR /app
ENV NODE_ENV=production PUBLIC_URL=http://localhost:4000

# ---------------------------------------------------------------------------
# Build stage: install every dependency (Prisma CLI and tsx included) and
# compile TypeScript.
# ---------------------------------------------------------------------------
FROM base AS build
ENV NODE_ENV=development
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# One-off importer/demo seeding target:
#   docker compose --profile seed run --rm seed
FROM build AS seed
ENV NODE_ENV=development
COPY prisma ./prisma
CMD ["npx", "tsx", "prisma/seed.ts"]

# Production dependency tree (drops vitest, tsx and other dev tooling).
FROM build AS pruned
RUN npm prune --omit=dev

# ---------------------------------------------------------------------------
# Runtime stage: migrations run at boot, then the API starts.
# ---------------------------------------------------------------------------
FROM base AS runtime
RUN apk add --no-cache openssl curl
COPY --from=pruned /app/node_modules ./node_modules
COPY --from=pruned /app/dist ./dist
COPY --from=pruned /app/prisma ./prisma
COPY --from=pruned /app/package.json ./package.json
# The Prisma CLI is a production dependency so `migrate deploy` works at boot.
COPY openapi.json ./openapi.json

RUN addgroup -S app && adduser -S app -G app && mkdir -p /app/storage && chown -R app:app /app
USER app

EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-4000}/health/ready" || exit 1

CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server.js"]
