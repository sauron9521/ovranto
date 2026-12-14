#!/bin/sh
set -eu
[ "$(id -u)" = 70 ]
[ -f /.dockerenv ]
[ "$PGDATA" = /var/lib/postgresql/data ]
[ "$(cat "$PGDATA/PG_VERSION")" = 17 ]
[ "$(stat -c '%u:%g' "$PGDATA")" = 70:70 ]
[ -s "$PGDATA/backup_manifest" ]
[ ! -e "$PGDATA/standby.signal" ]
[ ! -e "$PGDATA/recovery.signal" ]
pg_verifybackup "$PGDATA"
mkdir /tmp/target-socket
pid=
cleanup() {
  if [ -n "$pid" ]; then
    pg_ctl -D "$PGDATA" -m fast -w -t 20 stop >/dev/null 2>&1 || true
    wait "$pid" || true
  fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM
start() {
  /usr/local/bin/docker-entrypoint.sh postgres -c listen_addresses= \
    -c unix_socket_directories=/tmp/target-socket -c port=55432 \
    -c archive_mode=off -c shared_buffers=32MB > /tmp/target.log 2>&1 &
  pid=$!
  i=0
  while [ "$i" -lt 60 ]; do
    if [ "$(cat "/proc/$pid/comm" 2>/dev/null || true)" = postgres ] &&
      pg_isready -q -h /tmp/target-socket -p 55432; then break; fi
    kill -0 "$pid" || { cat /tmp/target.log; exit 1; }
    i=$((i+1))
    sleep 1
  done
  [ "$i" -lt 60 ] || { cat /tmp/target.log; exit 1; }
  grep -q 'Skipping initialization' /tmp/target.log
}
stop() {
  pg_ctl -D "$PGDATA" -m fast -w -t 30 stop
  wait "$pid"
  pid=
}
sql() { psql -X -v ON_ERROR_STOP=1 -qAt -h /tmp/target-socket -p 55432 -d postgres "$@"; }
start
[ "$(sql -c 'SHOW server_version_num')" = 170012 ]
[ "$(sql -c 'SELECT pg_is_in_recovery()')" = f ]
[ "$(sql -c "SELECT datcollate || '|' || datctype || '|' || datlocprovider::text FROM pg_database WHERE datname='postgres'")" = 'en_US.utf8|en_US.utf8|c' ]
[ "$(sql -c 'SELECT system_identifier = (SELECT system_identifier FROM pg_control_system()) FROM fixture_identity')" = t ]
[ "$(sql -c 'SELECT count(*) FROM fixture_copy')" = 2 ]
[ "$(sql -c 'SELECT value = chr(1040) FROM fixture_copy WHERE id=1')" = t ]
[ "$(sql -c "SELECT has_table_privilege('fixture_reader','fixture_copy','SELECT')")" = t ]
[ "$(sql -c 'SELECT count(*) FROM fixture_copy WHERE id=3')" = 0 ]
sql -c "INSERT INTO fixture_copy VALUES (4, 'copy-only-write');"
stop
start
[ "$(sql -c "SELECT value FROM fixture_copy WHERE id=4")" = copy-only-write ]
[ "$(sql -c 'SELECT count(*) FROM fixture_copy')" = 3 ]
stop
echo 'SYNTHETIC_COPY_UID_LOCALE_ROLE_RESTART_PASS'
