#!/usr/bin/env bash
set -euo pipefail
case "${RAILWAY_SERVICE_NAME:-}" in
  pms-postgres-synthetic|executive-postgres-historical) ;;
  *) echo 'D4-PG refused service identity' >&2; exit 2 ;;
esac
test -n "${RAILWAY_PROJECT_ID:-}"
test "${RAILWAY_PROJECT_ID}" = "${D4_EXPECTED_PROJECT_ID:-}"
test "${D4_CAP_VERIFIED:-}" = true
test "${POSTGRES_USER:-}" = lab_preparer
test "${POSTGRES_DB:-}" = xenia_lab_root
test "${#POSTGRES_PASSWORD}" -ge 32
test "${PGDATA:-}" = /tmp/d4-pgdata
test ! -d "$PGDATA/base"
start=$(date -u -d "${D4_FIRST_BILLABLE_AT:?}" +%s)
now=$(date -u +%s)
remaining=$(( start + 270*60 - now ))
test "$now" -ge "$start"
test "$remaining" -gt 0
test "$remaining" -le 16200
mkdir -p /var/run/postgresql
chown postgres:postgres /var/run/postgresql
echo "D4-PG ephemeral startup; process expiry in ${remaining}s"
exec timeout --signal=TERM --kill-after=10s "${remaining}s" docker-entrypoint.sh postgres \
  -c listen_addresses='*' -c max_connections=16 -c shared_buffers=64MB -c work_mem=4MB \
  -c maintenance_work_mem=32MB -c temp_file_limit=128MB -c max_wal_size=256MB \
  -c min_wal_size=80MB -c wal_level=minimal -c max_wal_senders=0 \
  -c fsync=on -c synchronous_commit=on -c full_page_writes=on -c track_io_timing=on \
  -c statement_timeout=10s -c lock_timeout=500ms -c idle_in_transaction_session_timeout=15s \
  -c log_statement=none -c log_min_error_statement=panic
