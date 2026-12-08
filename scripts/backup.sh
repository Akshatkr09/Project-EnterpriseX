#!/usr/bin/env sh
# Logical PostgreSQL backup for EnterpriseX.
#
#   ./scripts/backup.sh [output-directory]
#
# Works against the local compose stack by default. Set the standard PG*
# variables (or DATABASE_URL via scripts/backup-url.sh) for other hosts.
set -eu

OUT_DIR="${1:-./backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
CONTAINER="${COMPOSE_PROJECT_NAME:-enterprisex}-db-1"
FILE="${OUT_DIR}/enterprisex-${STAMP}.sql.gz"

mkdir -p "$OUT_DIR"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is required (or run pg_dump directly against your database)" >&2
  exit 1
fi

docker exec "$CONTAINER" pg_dump \
  --username "${POSTGRES_USER:-enterprisex}" \
  --dbname "${POSTGRES_DB:-enterprisex}" \
  --clean --if-exists --no-owner --no-privileges \
  | gzip -9 > "$FILE"

echo "Backup written to ${FILE}"
echo "Verify with: gzip -t ${FILE}"
