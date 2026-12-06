#!/usr/bin/env bash
# Writes a migration from the difference between the migrated dev database and prisma/schema, then applies it.
set -euo pipefail
name="${1:?usage: scripts/new-migration.sh <snake_case_name>}"
npx prisma migrate deploy >/dev/null
sql="$(npx prisma migrate diff --from-config-datasource --to-schema prisma/schema --script)"
if ! grep -qv '^-- This is an empty migration.' <<<"$sql" || [[ -z "${sql//[$'\t\r\n ']}" ]]; then
  echo "No schema changes."; exit 0
fi
dir="prisma/migrations/$(date -u +%Y%m%d%H%M%S)_${name}"
mkdir -p "$dir"
printf '%s\n' "$sql" > "$dir/migration.sql"
npx prisma migrate deploy >/dev/null
echo "Created and applied $dir"
