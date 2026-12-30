# Inactive candidate: keep the PostgreSQL base and replace its vulnerable UID helper.
FROM postgres:17-alpine@sha256:526f86d93c6ea08fd3f1fe5605650cacc781b2c6013169a0ad8f42c7d3d84f32
RUN apk upgrade --no-cache \
    && apk add --no-cache \
         'krb5-libs>=1.22.5-r0' \
         'busybox>=1.37.0-r35' 'busybox-binsh>=1.37.0-r35' 'ssl_client>=1.37.0-r35' \
         pgbackrest=2.58.0-r0 su-exec=0.3-r0 \
    && for script in /usr/local/bin/docker-entrypoint.sh /usr/local/bin/docker-ensure-initdb.sh; do \
         test "$(grep -c 'exec gosu postgres' "$script")" = 1 \
         && sed -i 's/exec gosu postgres/exec su-exec postgres/' "$script" \
         && ! grep -q gosu "$script" || exit 1; \
       done \
    && rm /usr/local/bin/gosu \
    && ! command -v gosu \
    && su-exec postgres id -u | grep -Fx 70 \
    && test "$(command -v postgres)" = /usr/local/bin/postgres \
    && postgres --version | grep -Fx 'postgres (PostgreSQL) 17.12' \
    && pgbackrest version | grep -Fx 'pgBackRest 2.58.0'
