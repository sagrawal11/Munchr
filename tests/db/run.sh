#!/usr/bin/env bash
# Disposable-Postgres checks for supabase/migrations: an upgrade from where the hosted project is, a legacy upgrade (old Supabase auto-grants → old
# migrations → seed → new migrations → assertions) and a clean install under today's Supabase defaults
# (no auto-grants) with the same role checks. Starts its own throwaway cluster on a Unix socket only
# (no TCP), ignores any PG* connection settings in the environment, and deletes everything on exit.
# It can never reach a hosted database.
#
#   npm run test:db                                        # Postgres on PATH
#   PG_BIN=/usr/local/opt/postgresql@17/bin npm run test:db  # match Supabase's major version
set -euo pipefail
cd "$(dirname "$0")/../.."
unset PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE PGSERVICEFILE DATABASE_URL

# First directory with both initdb and the server (Homebrew's libpq ships initdb without postgres).
if [[ -z "${PG_BIN:-}" ]]; then
  for d in "$(dirname "$(command -v initdb 2>/dev/null || echo /nonexistent)")" /usr/local/opt/postgresql@*/bin /opt/homebrew/opt/postgresql@*/bin /usr/lib/postgresql/*/bin; do
    if [[ -x "$d/initdb" && -x "$d/postgres" ]]; then PG_BIN="$d"; break; fi
  done
fi
[[ -n "${PG_BIN:-}" ]] || { echo "No Postgres server found. Install one or set PG_BIN." >&2; exit 1; }
LEGACY_UNTIL="20260618000100"   # last migration that existed before the R1 work
TMP="$(mktemp -d)"
cleanup() { "$PG_BIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

"$PG_BIN/initdb" -D "$TMP/data" -U postgres -A trust >/dev/null
"$PG_BIN/pg_ctl" -D "$TMP/data" -o "-k $TMP -c listen_addresses=''" -l "$TMP/log" -w start >/dev/null
echo "postgres $("$PG_BIN/postgres" --version | awk '{print $3}') (disposable, $TMP)"

db() { PGOPTIONS='-c client_min_messages=warning' "$PG_BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$TMP" -U postgres -d "$1" "${@:2}"; }
# Apply migrations with version in (after, upto]; empty bounds are open.
migrate() {
  for f in supabase/migrations/*.sql; do
    v="$(basename "$f" | cut -d_ -f1)"
    if [[ -z "$2" || "$v" > "$2" ]] && [[ -z "$3" || ! "$v" > "$3" ]]; then db "$1" -f "$f"; fi
  done
}

echo "== legacy upgrade"
db postgres -c "create database upgrade"
db upgrade -f tests/db/supabase-shim.sql
db upgrade -f tests/db/legacy-auto-expose.sql
migrate upgrade "" "$LEGACY_UNTIL"
db upgrade -f tests/db/legacy-seed.sql
migrate upgrade "$LEGACY_UNTIL" ""
db upgrade -f tests/db/inventory.test.sql
db upgrade -f tests/db/permissions.test.sql
db upgrade -f tests/db/events.test.sql
db upgrade -f tests/db/field-audit.test.sql
db upgrade -f tests/db/submissions.test.sql
db upgrade -f tests/db/publication.test.sql
db upgrade -f tests/db/imports.test.sql
db upgrade -f tests/db/connectors.test.sql
db upgrade -f tests/db/decisions.test.sql
db upgrade -f tests/db/trials.test.sql

echo "== upgrade from the hosted project's state (through 20260615000000, before organizations)"
db postgres -c "create database hosted"
db hosted -f tests/db/supabase-shim.sql
db hosted -f tests/db/legacy-auto-expose.sql
migrate hosted "" "20260615000000"
db hosted -f tests/db/pre-org-seed.sql
migrate hosted "20260615000000" ""
db hosted -f tests/db/pre-org.test.sql

echo "== clean install"
db postgres -c "create database clean"
db clean -f tests/db/supabase-shim.sql
migrate clean "" ""
db clean -f tests/db/clean-install.test.sql
# Same data and the same role checks on a brand-new project (current Supabase defaults, no auto-grants).
db clean -f tests/db/legacy-seed.sql
db clean -f tests/db/permissions.test.sql
db clean -f tests/db/events.test.sql
db clean -f tests/db/field-audit.test.sql
db clean -f tests/db/submissions.test.sql
db clean -f tests/db/publication.test.sql
db clean -f tests/db/imports.test.sql
db clean -f tests/db/connectors.test.sql
db clean -f tests/db/decisions.test.sql
db clean -f tests/db/trials.test.sql
echo "db tests: ok"
