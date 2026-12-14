#!/bin/sh
# Disposable, no-network exercise of the real upstream entrypoint.
set -eu
[ "$(id -u)" = 0 ]
[ -f /.dockerenv ]
[ ! -e "$PGDATA/PG_VERSION" ]
! command -v gosu
export POSTGRES_PASSWORD=synthetic-entrypoint-test-only
export POSTGRES_INITDB_ARGS='--locale=C --auth-local=trust --auth-host=scram-sha-256'
pid=
cleanup() {
  if [ -n "$pid" ]; then
    su-exec postgres pg_ctl -D "$PGDATA" -m fast -w -t 20 stop >/dev/null 2>&1 || true
    wait "$pid" || true
  fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM
start() {
  /usr/local/bin/docker-entrypoint.sh postgres -c listen_addresses= -c shared_buffers=32MB > /tmp/entrypoint.log 2>&1 &
  pid=$!
  i=0
  # The temporary initialization server is not the final exec'ed process.
  while [ "$i" -lt 60 ]; do
    if [ "$(cat "/proc/$pid/comm" 2>/dev/null || true)" = postgres ] &&
       su-exec postgres pg_isready -q; then break; fi
    # The child can transition to UID 70 between polls. Without CAP_KILL,
    # root cannot signal that child; EPERM is not evidence of process exit.
    # Inspect procfs instead and fail on a missing, dead or zombie child.
    awk '/^State:/ {live=($2!="Z" && $2!="X" && $2!="x")} END {exit !live}' \
      "/proc/$pid/status" 2>/dev/null || { cat /tmp/entrypoint.log; exit 1; }
    i=$((i+1)); sleep 1
  done
  [ "$i" -lt 60 ] || { cat /tmp/entrypoint.log; exit 1; }
  awk '/^Uid:/ {exit !($2==70 && $3==70 && $4==70 && $5==70)}' "/proc/$pid/status"
  awk '/^Gid:/ {exit !($2==70 && $3==70 && $4==70 && $5==70)}' "/proc/$pid/status"
}
stop() {
  su-exec postgres pg_ctl -D "$PGDATA" -m fast -w -t 20 stop
  wait "$pid"
  pid=
}
sql() { su-exec postgres psql -X -v ON_ERROR_STOP=1 -qAt -d postgres "$@"; }
start
sql -c "CREATE TABLE entrypoint_fixture (id integer PRIMARY KEY); INSERT INTO entrypoint_fixture VALUES (42);"
stop
start
[ "$(sql -c 'SELECT id FROM entrypoint_fixture')" = 42 ]
stop
echo 'POSTGRES_ENTRYPOINT_UID_RESTART_PASS'
