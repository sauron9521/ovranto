#!/bin/sh
set -eu
[ "$(id -u)" = 70 ]
[ -f /.dockerenv ]
[ -z "$(ls -A /copy)" ]
umask 077
mkdir /tmp/source-socket
initdb -D /tmp/source --locale=en_US.utf8 --encoding=UTF8 \
  --auth-local=trust --auth-host=reject --no-instructions >/dev/null
cat >> /tmp/source/postgresql.conf <<'CONF'
listen_addresses = ''
unix_socket_directories = '/tmp/source-socket'
port = 55431
wal_level = replica
archive_mode = off
shared_buffers = 32MB
CONF
cleanup() {
  if [ -f /tmp/source/postmaster.pid ]; then
    pg_ctl -D /tmp/source -m fast -w -t 20 stop >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM
pg_ctl -D /tmp/source -l /tmp/source.log -w -t 30 start
sql() { psql -X -v ON_ERROR_STOP=1 -qAt -h /tmp/source-socket -p 55431 -d postgres "$@"; }
sql -c "CREATE ROLE fixture_reader NOLOGIN;
CREATE TABLE fixture_copy (id integer PRIMARY KEY, value text NOT NULL);
INSERT INTO fixture_copy VALUES (1, chr(1040)), (2, 'before-copy');
GRANT SELECT ON fixture_copy TO fixture_reader;
CREATE TABLE fixture_identity AS SELECT system_identifier FROM pg_control_system();"
[ "$(sql -c 'SHOW server_version_num')" = 170012 ]
[ "$(sql -c "SELECT datcollate || '|' || datctype || '|' || datlocprovider::text FROM pg_database WHERE datname='postgres'")" = 'en_US.utf8|en_US.utf8|c' ]
pg_basebackup -D /copy -h /tmp/source-socket -p 55431 -U postgres \
  --format=plain --wal-method=stream --checkpoint=fast --no-password
pg_verifybackup /copy
[ "$(cat /copy/PG_VERSION)" = 17 ]
[ -s /copy/backup_manifest ]
sql -c "INSERT INTO fixture_copy VALUES (3, 'after-copy');"
[ "$(sql -c 'SELECT count(*) FROM fixture_copy')" = 3 ]
pg_ctl -D /tmp/source -m fast -w -t 30 stop
echo 'SYNTHETIC_BASEBACKUP_VERIFIED'
