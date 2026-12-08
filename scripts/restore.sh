#!/usr/bin/env sh
# Restore a backup produced by scripts/backup.sh into the running compose db.
#
#   ./scripts/restore.sh backups/enterprisex-20260101T000000Z.sql.gz
#
# This replaces the current schema. Stop the api service first so no writes
# race the restore, then start it again.
set -eu

if [ "$#" -ne 1 ]; then
  echo "usage: $0 <backup.sql.gz>" >&2
  exit 1
fi

FILE="$1"
CONTAINER="${COMPOSE_PROJECT_NAME:-enterprisex}-db-1"

if [ ! -f "$FILE" ]; then
  echo "backup not found: ${FILE}" >&2
  exit 1
fi

docker compose stop api
gunzip -c "$FILE" | docker exec -i "$CONTAINER" psql \
  --username "${POSTGRES_USER:-enterprisex}" \
  --dbname "${POSTGRES_DB:-enterprisex}" \
  --set ON_ERROR_STOP=1
docker compose start api

echo "Restored ${FILE}"
