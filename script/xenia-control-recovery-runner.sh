#!/usr/bin/env bash
# Bounded isolated PostgreSQL runner. It never freezes or activates the source.
set +x
set -Eeuo pipefail
umask 077
unset BASH_ENV ENV PGSERVICE PGSERVICEFILE
export PGPASSFILE=/dev/null
phase=guard
runtime_dir='' started=false
fail() { printf '{"status":"central_recovery_runner_needs_attention","check":"%s"}\n' "$1"; exit 1; }
[[ ${RAILWAY_PROJECT_ID:-} == 04d6392e-514a-4a35-963e-1322c0671eb7 &&
   ${RAILWAY_ENVIRONMENT_ID:-} == 4d702160-f43b-4fb4-b47d-d5531cfae523 ]] || fail wrong_project_or_environment
[[ ${RAILWAY_SERVICE_NAME:-} == xenia-control-recovery-test-20261217 ]] || fail wrong_recovery_service
[[ ${XENIA_CENTRAL_RESTORE_AUTHORIZATION:-} == CENTRAL_READ_ONLY_ISOLATED_RESTORE_20261217 ]] || fail authorization_missing
for item in OWNER_PASSWORD OWNER_USERNAME XENIA_INITIAL_ADMIN_PASSWORD DATABASE_URL RAILWAY_TOKEN RAILWAY_API_TOKEN; do
 [[ -z ${!item:-} ]] || fail unrelated_credential
done
for item in XENIA_RECOVERY_TEST_SOURCE_HOST XENIA_RECOVERY_TEST_SOURCE_USER XENIA_RECOVERY_TEST_SOURCE_DATABASE XENIA_RECOVERY_TEST_SOURCE_PASSWORD; do
 [[ -n ${!item:-} ]] || fail source_references_missing
done
[[ $XENIA_RECOVERY_TEST_SOURCE_HOST =~ ^[A-Za-z0-9][A-Za-z0-9.-]*\.railway\.internal$ ]] || fail private_source_host
[[ $XENIA_RECOVERY_TEST_SOURCE_USER =~ ^[A-Za-z0-9_-]+$ &&
   $XENIA_RECOVERY_TEST_SOURCE_DATABASE =~ ^[A-Za-z0-9_-]+$ ]] || fail source_connection_names
(( EUID != 0 )) || fail unprivileged_user_required
cleanup() {
 local result=$? removed=true
 trap - EXIT TERM INT HUP
 set +e
 if [[ $started == true ]]; then
  pg_ctl -D "$runtime_dir/data" -m immediate -t 10 -w stop >/dev/null 2>&1 || removed=false
 fi
 if [[ -n $runtime_dir && $runtime_dir == /tmp/xenia-central-runtime.* ]]; then
  rm -rf -- "$runtime_dir" || removed=false
  [[ ! -e $runtime_dir ]] || removed=false
 fi
 if [[ $removed != true ]]; then
  printf '%s\n' '{"status":"central_recovery_runner_needs_attention","check":"temporary_postgres_cleanup"}'
  exit 1
 fi
 printf '{"status":"central_recovery_runner_cleanup","temporaryPostgresRemoved":true,"sourceWrites":0,"exitCode":%s}\n' "$result"
 exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT HUP
trap 'exit 124' TERM
runtime_dir=$(mktemp -d /tmp/xenia-central-runtime.XXXXXXXX)
mkdir -m 700 "$runtime_dir/socket"
phase=initialize_isolated_postgres
initdb -D "$runtime_dir/data" --username=postgres --auth-local=trust --auth-host=trust --no-locale --encoding=UTF8 >"$runtime_dir/init.log" 2>&1 || fail "$phase"
phase=start_isolated_postgres
pg_ctl -D "$runtime_dir/data" -l "$runtime_dir/postgres.log" -o "-h 127.0.0.1 -p 5432 -k $runtime_dir/socket -c unix_socket_permissions=0700" -w -t 15 start >/dev/null 2>&1 || fail "$phase"
started=true
createdb -h 127.0.0.1 -p 5432 -U postgres railway >/dev/null 2>&1 || fail create_isolated_target
export PGUSER=postgres PGDATABASE=railway
export XENIA_RECOVERY_TARGET_LOG_FILE="$runtime_dir/postgres.log"
[[ $(pg_dump --version) =~ PostgreSQL\)\ 18\.7([[:space:]]|$) &&
   $(pg_restore --version) =~ PostgreSQL\)\ 18\.7([[:space:]]|$) ]] || fail postgres_client_patch_version
printf '%s\n' '{"status":"central_recovery_runner_started","readOnlySource":true,"isolatedTarget":true,"loopbackOnly":true,"clientVersion":"18.7"}'
bash "$(dirname -- "${BASH_SOURCE[0]}")/xenia-control-restore-drill.sh" --target-service xenia-control-recovery-test-20261217 --confirm ISOLATED_REVIEW_ONLY
