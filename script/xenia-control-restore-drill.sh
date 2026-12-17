#!/usr/bin/env bash
# Technical PostgreSQL drill for the reviewed 19-table catalog at 04c5842.
# Source connections are read-only. It does not activate a recovered application.
set +x
set -Eeuo pipefail
umask 077
unset PGSERVICE PGSERVICEFILE
export PGPASSFILE=/dev/null
exec {report_fd}>&1

phase=arguments cleanup_ready=false
scratch='' review_db='' review_created=false holder_pid=''
holder_in='' holder_out='' verified=false claim=''
table_count=0 retained_tables=0 archive_bytes=0 source_digest='' archive_digest=''
target_user=${PGUSER:-postgres} target_database=${PGDATABASE:-railway}
expected_digest=2a7550fdb91459480d19cf74f2e619d6f43018f343afce62b09b99468e968dd9

fail() {
  phase=$1
  if [[ $cleanup_ready == false ]]; then printf '{"status":"central_restore_drill_needs_attention","check":"%s"}\n' "$phase" >&"$report_fd"; fi
  exit 1
}
[[ $# == 4 && $1 == --target-service && $3 == --confirm && $4 == ISOLATED_REVIEW_ONLY ]] || fail arguments
expected_service=$2
[[ $expected_service =~ ^xenia-control-recovery-test-[0-9]{8}$ ]] || fail target_service_name
[[ ${RAILWAY_SERVICE_NAME:-} == "$expected_service" ]] || fail wrong_recovery_service
for item in XENIA_RECOVERY_TEST_SOURCE_HOST XENIA_RECOVERY_TEST_SOURCE_USER XENIA_RECOVERY_TEST_SOURCE_DATABASE XENIA_RECOVERY_TEST_SOURCE_PASSWORD; do
  [[ -n ${!item:-} ]] || fail source_references_missing
done
[[ $XENIA_RECOVERY_TEST_SOURCE_HOST =~ ^[A-Za-z0-9][A-Za-z0-9.-]*\.railway\.internal$ ]] || fail private_source_host
[[ $XENIA_RECOVERY_TEST_SOURCE_USER =~ ^[A-Za-z0-9_-]+$ && $XENIA_RECOVERY_TEST_SOURCE_DATABASE =~ ^[A-Za-z0-9_-]+$ ]] || fail source_connection_names
[[ $target_user =~ ^[A-Za-z0-9_-]+$ && $target_database =~ ^[A-Za-z0-9_-]+$ ]] || fail target_connection_names
for tool in psql pg_dump pg_restore timeout stdbuf sha256sum head wc cmp mktemp mkdir rm date sleep cat; do
  command -v "$tool" >/dev/null || fail required_tool_missing
done
[[ $(pg_dump --version) =~ PostgreSQL\)\ 18\. && $(pg_restore --version) =~ PostgreSQL\)\ 18\. ]] || fail postgres_client_version

source_exec() (
  export PGHOST="$XENIA_RECOVERY_TEST_SOURCE_HOST" PGHOSTADDR='' PGPORT=5432
  export PGUSER="$XENIA_RECOVERY_TEST_SOURCE_USER" PGDATABASE="$XENIA_RECOVERY_TEST_SOURCE_DATABASE"
  export PGPASSWORD="$XENIA_RECOVERY_TEST_SOURCE_PASSWORD" PGCONNECT_TIMEOUT=5 PGSSLMODE=require
  export PGAPPNAME=xenia-central-isolated-restore-drill
  export PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=60000 -c lock_timeout=1000 -c idle_in_transaction_session_timeout=180000 -c timezone=UTC -c datestyle=ISO,MDY -c intervalstyle=postgres -c extra_float_digits=3 -c bytea_output=hex -c search_path=pg_catalog'
  exec "$@"
)
target_exec() (
  local db=$1; shift
  export PGHOST=127.0.0.1 PGHOSTADDR=127.0.0.1 PGPORT=5432
  export PGUSER="$target_user" PGDATABASE="$db" PGCONNECT_TIMEOUT=5
  export PGAPPNAME=xenia-central-isolated-restore-target
  export PGOPTIONS='-c log_error_verbosity=verbose -c log_min_error_statement=panic -c statement_timeout=60000 -c lock_timeout=1000 -c timezone=UTC -c datestyle=ISO,MDY -c intervalstyle=postgres -c extra_float_digits=3 -c bytea_output=hex -c search_path=pg_catalog'
  exec "$@"
)
src() { source_exec timeout -k 2s 65s psql -X -w -qAt -v ON_ERROR_STOP=1 "$@" 2>"$scratch/source-error"; }
dst() { local db=$1; shift; target_exec "$db" timeout -k 2s 65s psql -X -w -qAt -v ON_ERROR_STOP=1 "$@" 2>"$scratch/target-error"; }
stop_holder() {
  if [[ -n $holder_in ]]; then
    { printf 'ROLLBACK;\n\\q\n' >&"$holder_in"; } 2>/dev/null || true
    exec {holder_in}>&- || true
    holder_in=''
  fi
  if [[ -n $holder_pid ]]; then
    for ((n=0;n<20;n++)); do kill -0 "$holder_pid" 2>/dev/null || break; sleep 0.1; done
    kill -TERM "$holder_pid" 2>/dev/null || true
    wait "$holder_pid" 2>/dev/null || true
    holder_pid=''
  fi
  if [[ -n $holder_out ]]; then exec {holder_out}<&- || true; holder_out=''; fi
}
cleanup() {
  local code=$? removed=true files_removed=true
  trap - EXIT TERM INT HUP
  set +e
  stop_holder
  if [[ $review_created == true ]]; then
    if [[ $review_db =~ ^xenia_review_[a-f0-9]{32}$ ]]; then
      target_exec "$target_database" timeout -k 1s 8s psql -X -w -qAt -v ON_ERROR_STOP=1 -v review_db="$review_db" \
        >"$scratch/drop-output" 2>"$scratch/drop-error" <<'SQL'
DROP DATABASE :"review_db" WITH (FORCE);
SQL
      [[ $? == 0 ]] || removed=false
    else removed=false; fi
  fi
  if [[ -n $scratch && $scratch == /tmp/xenia-central-drill.* ]]; then
    rm -rf -- "$scratch" || files_removed=false
    [[ ! -e $scratch ]] || files_removed=false
  fi
  if [[ $verified == true && $code == 0 && $removed == true && $files_removed == true ]]; then
    printf '{"status":"central_logical_restore_verified","postgresMajor":18,"tables":%s,"retainedDataTables":%s,"transientTablesEmpty":4,"reviewedSchemaVersion":6,"observationTablesRetained":2,"restoredObservationsFenced":true,"sameSnapshot":true,"tableDataHashesMatch":true,"catalogMatches":true,"constraintsValid":true,"restoredAccessDisabled":true,"recoveryFenceVerified":true,"sourceWrites":0,"archiveBytes":%s,"archiveSha256":"%s","dataFingerprint":"%s","reviewDatabaseRemoved":true,"temporaryFilesRemoved":true,"applicationVerified":false,"nativeSnapshotRestored":false}\n' \
      "$table_count" "$retained_tables" "$archive_bytes" "$archive_digest" "$source_digest" >&"$report_fd"
    exit 0
  fi
  printf '{"status":"central_restore_drill_needs_attention","check":"%s","reviewDatabaseRemoved":%s,"temporaryFilesRemoved":%s,"sourceWrites":0,"applicationVerified":false,"nativeSnapshotRestored":false}\n' \
    "$phase" "$removed" "$files_removed" >&"$report_fd"
  exit 1
}
cleanup_ready=true
trap cleanup EXIT
trap 'phase=interrupted; exit 130' INT HUP
trap 'phase=deadline_or_termination; exit 124' TERM
scratch=$(mktemp -d /tmp/xenia-central-drill.XXXXXXXX)
phase=database_identity
target_id=$(dst "$target_database" -c 'SELECT system_identifier::text FROM pg_control_system()')
source_id=$(src -c 'SELECT system_identifier::text FROM pg_control_system()')
[[ $target_id =~ ^[0-9]+$ && $source_id =~ ^[0-9]+$ && $target_id != "$source_id" ]] || fail distinct_physical_target
[[ $(dst "$target_database" -c "SELECT current_setting('server_version_num')::int/10000") == 18 ]] || fail target_postgres_version
phase=empty_target
[[ $(dst "$target_database" <<'SQL'
SELECT NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname !~ '^pg_toast' AND n.nspname !~ '^pg_temp'
 AND c.relkind IN ('r','p','v','m','S','f'))
 AND NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname<>'plpgsql')
 AND NOT EXISTS(SELECT 1 FROM pg_foreign_server) AND NOT EXISTS(SELECT 1 FROM pg_subscription)
 AND NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public')
 AND nspname !~ '^pg_toast' AND nspname !~ '^pg_temp');
SQL
) == t ]] || fail target_not_empty
claim=/tmp/xenia-central-drill-attempt-${expected_service}
mkdir -m 700 "$claim" 2>/dev/null || fail attempt_already_started

phase=source_snapshot
coproc SNAPSHOT_HOLDER { source_exec timeout -k 2s 180s stdbuf -oL psql -X -w -qAt -v ON_ERROR_STOP=1 2>"$scratch/snapshot-error"; }
holder_pid=$SNAPSHOT_HOLDER_PID
exec {holder_in}>&"${SNAPSHOT_HOLDER[1]}"
exec {holder_out}<&"${SNAPSHOT_HOLDER[0]}"
printf "SELECT CASE WHEN pg_try_advisory_lock_shared(87934256) THEN 'locked' ELSE 'busy' END;\nBEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot();\n" >&"$holder_in"
IFS= read -r -t 15 locked <&"$holder_out"
[[ $locked == locked ]] || fail source_recovery_in_progress
IFS= read -r -t 15 snapshot <&"$holder_out"
[[ $snapshot =~ ^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{8}-[0-9]+$ ]] || fail exported_snapshot
snapshot_begin="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET TRANSACTION SNAPSHOT '$snapshot';"
phase=source_profile
source_profile=$(src <<SQL
$snapshot_begin
SELECT current_setting('server_version_num')::int/10000=18
 AND current_setting('transaction_read_only')='on'
 AND EXISTS(SELECT 1 FROM xenia_control.recovery_state WHERE singleton AND state='ready')
 AND EXISTS(SELECT 1 FROM xenia_control.recovery_schema WHERE version=1 AND digest='$expected_digest')
 AND NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname<>'plpgsql')
 AND NOT EXISTS(SELECT 1 FROM pg_foreign_server) AND NOT EXISTS(SELECT 1 FROM pg_subscription)
 AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname !~ '^pg_toast' AND n.nspname !~ '^pg_temp'
  AND (c.relkind IN ('p','f','m','v') OR (c.relkind='r' AND n.nspname<>'xenia_control')))
 AND NOT EXISTS(SELECT 1 FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
  WHERE n.nspname='xenia_control' AND NOT c.convalidated)
 AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='xenia_control' AND c.relkind='r' AND c.relname NOT IN ('recovery_schema','recovery_state')
  AND NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgname='xenia_central_fence' AND NOT t.tgisinternal));
ROLLBACK;
SQL
)
[[ $source_profile == t ]] || fail source_profile
src <<SQL >"$scratch/tables"
$snapshot_begin
SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='xenia_control' AND c.relkind='r' ORDER BY c.relname COLLATE "C";
ROLLBACK;
SQL
mapfile -t tables <"$scratch/tables"
table_count=${#tables[@]}
[[ $table_count == 19 ]] || fail table_inventory
cat >"$scratch/expected-tables" <<'CATALOG'
audit
customer_schema_migrations
memberships
offsite_backups
offsite_schema
operations_signals
organization_administrators
organization_people
organizations
pms_grants
pms_installations
pms_leases
pms_recovery_points
principals
properties
recovery_schema
recovery_state
sessions
supervision_signals
CATALOG
cmp -s "$scratch/tables" "$scratch/expected-tables" || fail unreviewed_table_inventory
cat >"$scratch/expected-migrations" <<'MIGRATIONS'
1|2c2af32172b06278f65bc5f818f031c8ff44afc5c5ebecbc03818725d7d21a78
2|25d665c237f2db2c3130f63ba41e53438bac36fcabd97029cdc8b5ae5485c558
3|0abefd3e01096a4786ad2ba9062da31c8f1926d2da91d90f19a4c3ee13a99d92
4|c4663f2792471a56c878cfbb0c245a28437d77faeecd2c55e11a3a5c8a657953
5|4ffdf96fdfa881fee4b8e68a45a65051cd2912550d6b80116e1f70cf4b386086
6|b33f59ddd4f433a6b06dd3e2a27196b5f45e1821ed9fb1da84ad1916c2ebf850
MIGRATIONS
src <<SQL >"$scratch/migrations"
$snapshot_begin
SELECT version::text||'|'||digest FROM xenia_control.customer_schema_migrations ORDER BY version;
ROLLBACK;
SQL
cmp -s "$scratch/migrations" "$scratch/expected-migrations" || fail unreviewed_schema_migrations
for table in "${tables[@]}"; do [[ $table =~ ^[a-z][a-z0-9_]*$ ]] || fail table_name; done
for table in principals organization_people pms_installations properties pms_recovery_points sessions pms_leases pms_grants recovery_state recovery_schema; do
  [[ $'\n'$(cat "$scratch/tables")$'\n' == *$'\n'"$table"$'\n'* ]] || fail required_table_missing
done

# These statements expose only schema metadata, row counts and SHA-256 hashes.
cat >"$scratch/compare-body.sql" <<'SQL'
COPY (SELECT 'column',c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,
 COALESCE(pg_get_expr(d.adbin,d.adrelid),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 JOIN pg_attribute a ON a.attrelid=c.oid LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
 WHERE n.nspname='xenia_control' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
 ORDER BY c.relname COLLATE "C",a.attnum) TO STDOUT;
COPY (SELECT 'constraint',r.relname,c.conname,c.contype,pg_get_constraintdef(c.oid,false),c.convalidated
 FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
 WHERE n.nspname='xenia_control' ORDER BY r.relname COLLATE "C",c.conname COLLATE "C") TO STDOUT;
COPY (SELECT 'index',r.relname,i.relname,pg_get_indexdef(i.oid) FROM pg_index x JOIN pg_class r ON r.oid=x.indrelid
 JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_namespace n ON n.oid=r.relnamespace
 WHERE n.nspname='xenia_control' ORDER BY r.relname COLLATE "C",i.relname COLLATE "C") TO STDOUT;
COPY (SELECT 'trigger',r.relname,t.tgname,pg_get_triggerdef(t.oid,false) FROM pg_trigger t
 JOIN pg_class r ON r.oid=t.tgrelid JOIN pg_namespace n ON n.oid=r.relnamespace
 WHERE n.nspname='xenia_control' AND NOT t.tgisinternal ORDER BY r.relname COLLATE "C",t.tgname COLLATE "C") TO STDOUT;
SQL
for table in "${tables[@]}"; do
  case $table in sessions|pms_leases|pms_grants|recovery_state) continue ;; esac
  retained_tables=$((retained_tables+1))
  printf 'COPY (SELECT '\''count'\'', '\''%s'\'', count(*)::text FROM xenia_control."%s") TO STDOUT;\n' "$table" "$table" >>"$scratch/compare-body.sql"
  printf 'COPY (SELECT '\''row'\'', '\''%s'\'', q.h FROM (SELECT encode(sha256(convert_to(row_to_json(t)::text,'\''UTF8'\'')),'\''hex'\'') AS h FROM xenia_control."%s" t) q ORDER BY q.h COLLATE "C") TO STDOUT;\n' "$table" "$table" >>"$scratch/compare-body.sql"
done
phase=capture
source_exec timeout -k 2s 65s pg_dump --no-password --format=custom --compress=gzip:6 --no-owner --no-acl \
 --schema=xenia_control --snapshot="$snapshot" --lock-wait-timeout=1000 \
 --exclude-table-data=xenia_control.sessions --exclude-table-data=xenia_control.pms_leases \
 --exclude-table-data=xenia_control.pms_grants --exclude-table-data=xenia_control.recovery_state \
 2>"$scratch/dump-error" | head -c 134217729 >"$scratch/archive.dump"
archive_bytes=$(wc -c <"$scratch/archive.dump")
[[ $archive_bytes -gt 0 && $archive_bytes -le 134217728 ]] || fail archive_limit
archive_digest=$(sha256sum "$scratch/archive.dump"); archive_digest=${archive_digest%% *}
phase=source_fingerprint
{ printf '%s\n' "$snapshot_begin"; cat "$scratch/compare-body.sql"; printf 'ROLLBACK;\n'; } >"$scratch/source-compare.sql"
src -f "$scratch/source-compare.sql" | head -c 16777217 >"$scratch/source-fingerprint"
[[ $(wc -c <"$scratch/source-fingerprint") -le 16777216 ]] || fail fingerprint_limit
source_digest=$(sha256sum "$scratch/source-fingerprint"); source_digest=${source_digest%% *}
stop_holder

phase=create_review_database
review_db=$(dst "$target_database" -c "SELECT 'xenia_review_'||replace(gen_random_uuid()::text,'-','')")
[[ $review_db =~ ^xenia_review_[a-f0-9]{32}$ && $review_db != "$target_database" ]] || fail review_database_name
dst "$target_database" -v review_db="$review_db" <<'SQL' >"$scratch/create-output"
CREATE DATABASE :"review_db" TEMPLATE template0;
SQL
review_created=true
phase=restore
if target_exec "$review_db" timeout -k 2s 65s pg_restore --no-password --no-owner --no-acl --no-security-labels \
 --no-publications --no-subscriptions --no-tablespaces --exit-on-error --single-transaction \
 --dbname="$review_db" "$scratch/archive.dump" >"$scratch/restore-output" 2>"$scratch/restore-error"; then
 :
else
 restore_exit=$?
 # Classify known PostgreSQL failures without copying SQL, connection strings,
 # identifiers, row values or arbitrary stderr into the report.
 restore_error=$(<"$scratch/restore-error")
 restore_lower=${restore_error,,}
 restore_flags=""
 for word in option argument symbol lookup library query sql header input file archive version format bytes end short read permission denied exists syntax encoding database relation column function memory timeout connection transaction multiple commands prepared statement default generated identity value reference insert copy duplicate null check cannot use constraint select create alter set table profile data block index; do
  [[ $restore_lower != *"$word"* ]] || restore_flags+=" $word"
 done
 restore_sqlstate=unavailable
 if [[ ${XENIA_RECOVERY_TARGET_LOG_FILE:-} == /tmp/xenia-central-runtime.*/postgres.log && -f $XENIA_RECOVERY_TARGET_LOG_FILE ]]; then
  while IFS= read -r error_line; do
   if [[ $error_line =~ ERROR:[[:space:]]+([0-9A-Z]{5}): ]]; then restore_sqlstate=${BASH_REMATCH[1]}; fi
  done <"$XENIA_RECOVERY_TARGET_LOG_FILE"
 fi
 printf '{"status":"central_restore_client_diagnostic","clientExit":%s,"sqlstate":"%s","knownWordFlags":"%s"}\n' "$restore_exit" "$restore_sqlstate" "$restore_flags" >&"$report_fd"
 case $restore_lower in
  *"symbol lookup"*|*"undefined symbol"*) phase=restore_client_library ;;
  *"unrecognized option"*|*"invalid option"*|*"too many command-line"*) phase=restore_client_arguments ;;
  *"input file"*|*"archive"*|*"end of file"*) phase=restore_archive_input ;;
  *"unrecognized configuration parameter"*) phase=restore_unsupported_setting ;;
  *"unsupported version"*|*"unsupported compression"*) phase=restore_unsupported_archive ;;
  *"permission denied"*) phase=restore_permission ;;
  *"already exists"*) phase=restore_object_exists ;;
  *"does not exist"*) phase=restore_dependency_missing ;;
  *"bloqueadas"*) phase=restore_recovery_fence ;;
  *"violates"*) phase=restore_constraint ;;
  *"syntax error"*) phase=restore_sql_syntax ;;
  *"collation"*|*"locale"*) phase=restore_locale ;;
  *"cannot execute"*"read-only"*) phase=restore_read_only_target ;;
  *"could not connect"*|*"connection"*closed*|*"server closed"*) phase=restore_connection ;;
  *) phase=restore_unclassified ;;
 esac
 exit 1
fi
phase=compare
{ printf 'BEGIN READ ONLY;\n'; cat "$scratch/compare-body.sql"; printf 'ROLLBACK;\n'; } >"$scratch/target-compare.sql"
dst "$review_db" -f "$scratch/target-compare.sql" | head -c 16777217 >"$scratch/target-fingerprint"
[[ $(wc -c <"$scratch/target-fingerprint") -le 16777216 ]] || fail fingerprint_limit
cmp -s "$scratch/source-fingerprint" "$scratch/target-fingerprint" || fail restored_data_or_catalog_mismatch
phase=transient_access
[[ $(dst "$review_db" -c 'SELECT NOT EXISTS(SELECT 1 FROM xenia_control.sessions UNION ALL SELECT 1 FROM xenia_control.pms_leases UNION ALL SELECT 1 FROM xenia_control.pms_grants UNION ALL SELECT 1 FROM xenia_control.recovery_state)') == t ]] || fail transient_access_present
phase=disable_restored_access
dst "$review_db" <<'SQL' >"$scratch/sanitize-output"
BEGIN;
INSERT INTO xenia_control.recovery_state(singleton,control_id,runtime_id,state,maintenance_pid,review_required)
 VALUES(true,gen_random_uuid(),gen_random_uuid(),'restored',pg_backend_pid(),true);
UPDATE xenia_control.principals SET active=false,session_version=session_version+1;
UPDATE xenia_control.organization_people SET active=false;
UPDATE xenia_control.pms_installations SET enabled=false,secret_hash=repeat('0',64),verified_revision=NULL,active_runtime_id=NULL;
UPDATE xenia_control.properties SET status='provisioning';
UPDATE xenia_control.pms_recovery_points SET cancelled_at=COALESCE(cancelled_at,now());
UPDATE xenia_control.recovery_state SET maintenance_pid=NULL WHERE singleton;
COMMIT;
DO $$ BEGIN
 BEGIN
  UPDATE xenia_control.principals SET active=active WHERE false;
  RAISE EXCEPTION 'recovery fence missing';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
 END;
END $$;
SQL
[[ $(dst "$review_db" -c "SELECT NOT EXISTS(SELECT 1 FROM xenia_control.principals WHERE active) AND NOT EXISTS(SELECT 1 FROM xenia_control.organization_people WHERE active) AND NOT EXISTS(SELECT 1 FROM xenia_control.pms_installations WHERE enabled) AND EXISTS(SELECT 1 FROM xenia_control.recovery_state WHERE singleton AND state='restored' AND maintenance_pid IS NULL AND review_required) AND NOT EXISTS(SELECT 1 FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='xenia_control' AND NOT c.convalidated)") == t ]] || fail restored_access_not_disabled
phase=supervision_recovery_fences
dst "$review_db" <<'SQL' >"$scratch/supervision-fences"
DO $$ BEGIN
 BEGIN
  UPDATE xenia_control.operations_signals SET payload=payload WHERE false;
  RAISE EXCEPTION 'operations recovery fence missing';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
 END;
 BEGIN
  UPDATE xenia_control.supervision_signals SET payload=payload WHERE false;
  RAISE EXCEPTION 'supervision recovery fence missing';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
 END;
END $$;
SELECT NOT EXISTS(
 SELECT 1 FROM xenia_control.operations_signals s JOIN xenia_control.recovery_state r
 ON r.singleton AND s.central_runtime_id=r.runtime_id)
 AND NOT EXISTS(
 SELECT 1 FROM xenia_control.supervision_signals s JOIN xenia_control.pms_installations i
 ON i.client_id=s.client_id AND i.enabled AND i.secret_hash=s.credential_hash) AS observations_fenced;
SQL
[[ $(cat "$scratch/supervision-fences") == t ]] || fail restored_observation_authority
verified=true
phase=cleanup
