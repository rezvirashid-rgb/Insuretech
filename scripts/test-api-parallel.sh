#!/usr/bin/env bash
# Runs the API tests as N shards side by side. Each shard has its own database, so they cannot affect each other.
# Same tests as `pnpm --filter @rokkhok/api test`, only faster. Needs local Postgres with the standard dev roles.
# The split is for speed only: run `pnpm test` on one database, as GitHub does, before a push. Some faults show only there.
set -u
N="${1:-3}"; cd "$(dirname "$0")/../apps/api"; export PGPASSWORD=rokkhok
logs=$(mktemp -d); pids=()
for i in $(seq 1 "$N"); do
  db="rokkhok_test_$i"
  psql -w -h localhost -U rokkhok -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 || psql -w -q -h localhost -U rokkhok -d postgres -c "CREATE DATABASE $db"
  DATABASE_URL_OWNER="postgresql://rokkhok:rokkhok@localhost:5432/$db" DATABASE_URL="postgresql://rokkhok:rokkhok@localhost:5432/$db" npx prisma migrate deploy >"$logs/migrate$i" 2>&1 || { cat "$logs/migrate$i"; exit 1; }
  TEST_DB="$db" npx vitest run --shard="$i/$N" >"$logs/$i" 2>&1 & pids+=($!)
done
fail=0
for i in $(seq 1 "$N"); do
  wait "${pids[$((i - 1))]}" || fail=1
  grep -E "FAIL|Error:|✗|×|Test Files|     Tests|❯ test/" "$logs/$i" | sort -u | head -60
done
echo "logs: $logs"; exit $fail
