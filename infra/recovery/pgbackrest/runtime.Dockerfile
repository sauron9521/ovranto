# Inactive candidate: preserve the official PostgreSQL entrypoint and UID transition.
FROM postgres:17-alpine@sha256:526f86d93c6ea08fd3f1fe5605650cacc781b2c6013169a0ad8f42c7d3d84f32
RUN apk add --no-cache pgbackrest=2.58.0-r0 \
    && test "$(command -v postgres)" = /usr/local/bin/postgres \
    && postgres --version | grep -Fx 'postgres (PostgreSQL) 17.12' \
    && pgbackrest version | grep -Fx 'pgBackRest 2.58.0'
