#!/usr/bin/env bash
# Writes a migration from the difference between the migrated dev database and prisma/schema, then applies it.
set -euo pipefail
name="${1:?usage: scripts/new-migration.sh <snake_case_name>}"
npx prisma migrate deploy >/dev/null
tmp="$(mktemp)"
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema --script > "$tmp"
if ! grep -q '[^[:space:]]' <(grep -v '^--' "$tmp"); then
  rm -f "$tmp"; echo "No schema changes."; exit 0
fi
dir="prisma/migrations/$(date -u +%Y%m%d%H%M%S)_${name}"
mkdir -p "$dir"
mv "$tmp" "$dir/migration.sql"
npx prisma migrate deploy >/dev/null
echo "Created and applied $dir"
