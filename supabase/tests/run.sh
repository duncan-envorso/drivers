#!/usr/bin/env bash
# Applies the migrations to a throwaway Postgres and runs the SQL tests.
# Needs Postgres 15+ binaries (initdb, pg_ctl, psql) on PATH or in PG_BIN.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
PG_BIN="${PG_BIN:-$(dirname "$(command -v initdb || ls /usr/lib/postgresql/*/bin/initdb | tail -1)")}"
data="$(mktemp -d)"
port="${PGPORT_TEST:-54329}"
run() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
[ "$(id -u)" = 0 ] && chown postgres "$data"
run "'$PG_BIN/initdb' -D '$data' -U postgres -A trust" >/dev/null
run "'$PG_BIN/pg_ctl' -D '$data' -o '-p $port -k /tmp -c listen_addresses=' -l '$data/log' -w start" >/dev/null
trap 'run "\"$PG_BIN/pg_ctl\" -D \"$data\" -m immediate stop" >/dev/null; rm -rf "$data"' EXIT
psql_() { "$PG_BIN/psql" -h /tmp -p "$port" -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
psql_ -f "$here/stub_supabase.sql"
for f in "$root"/migrations/*.sql; do psql_ -f "$f"; done
# The sample data must load too.
psql_ -1 -f "$root/seed.sql" -c "delete from public.fare_rules; delete from public.fare_zones;"
psql_ -f "$here/helpers.sql"
for t in "$here"/*.test.sql; do
  echo "== $(basename "$t")"
  psql_ -o /dev/null -f "$t" 2>&1 | sed -n "s/.*NOTICE:  //p; /ERROR/p"
  [ "${PIPESTATUS[0]}" = 0 ]
done
echo "All database tests passed."
