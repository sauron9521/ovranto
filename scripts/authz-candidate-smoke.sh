#!/usr/bin/env bash
# Disposable, internal namespace only. No host ports or existing staging resources.
set -euo pipefail
[[ "$#" == 2 ]]
image="$1"
migrate="$2"
[[ "$image" =~ ^(ovranto-authz-candidate:[a-z0-9-]+|sha256:[a-f0-9]{64})$ ]]
[[ "$migrate" =~ ^ghcr\.io/[a-z0-9_.-]+/[a-z0-9_.-]+@sha256:[a-f0-9]{64}$ ]]
# Pre-pull outside this script; never resolve mutable tags from inside the namespace.
docker image inspect "$image" "$migrate" >/dev/null
nonce="$(openssl rand -hex 8)"
net="authz-candidate-$nonce-net"
pg="authz-candidate-$nonce-pg"
redis="authz-candidate-$nonce-redis"
api="authz-candidate-$nonce-api"
docker network create --internal "$net" >/dev/null
cleanup() {
  docker rm -f "$api" "$redis" "$pg" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 1' INT TERM
pass="$(openssl rand -hex 24)"
docker run --pull never --rm -d --name "$pg" --network "$net" \
  -e POSTGRES_PASSWORD="$pass" -e POSTGRES_DB=authz_candidate_test postgres:17-alpine >/dev/null
docker run --pull never --rm -d --name "$redis" --network "container:$pg" redis:7-alpine >/dev/null
for _ in $(seq 1 30); do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres -d authz_candidate_test >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres -d authz_candidate_test >/dev/null
export DATABASE_URL="postgresql://postgres:$pass@127.0.0.1:5432/authz_candidate_test?schema=public"
docker run --pull never --rm --network "container:$pg" -e DATABASE_URL "$migrate" >/dev/null 2>&1
export TEST_DATABASE_URL="$DATABASE_URL" REDIS_URL=redis://127.0.0.1:6379 TEST_REDIS_URL=redis://127.0.0.1:6379
export AUTHZ_CANDIDATE_REHEARSAL=1 NOTIFICATION_DISPATCH_ENABLED=false NOTIFICATION_EMAIL_ENABLED=false
export NOTIFICATION_RETENTION_MODE=off ADMIN_MEMBERSHIP_SHADOW_MODE=off
export APP_URL=http://localhost:3000 JWT_ISSUER=http://localhost:3000 CORS_ORIGINS=http://localhost:3000
JWT_SECRET="$(openssl rand -hex 32)"
export JWT_SECRET
# Do not dump container config or application logs; only fixed readiness marker.
docker run --pull never -d --name "$api" --network "container:$pg" --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=32m --cap-drop ALL --security-opt no-new-privileges \
  --memory 512m --cpus 1 --pids-limit 128 \
  -e DATABASE_URL -e TEST_DATABASE_URL -e REDIS_URL -e TEST_REDIS_URL \
  -e AUTHZ_CANDIDATE_REHEARSAL -e NOTIFICATION_DISPATCH_ENABLED -e NOTIFICATION_EMAIL_ENABLED \
  -e NOTIFICATION_RETENTION_MODE -e ADMIN_MEMBERSHIP_SHADOW_MODE \
  -e APP_URL -e JWT_ISSUER -e CORS_ORIGINS -e JWT_SECRET "$image" >/dev/null
port=""
for _ in $(seq 1 30); do
  port="$(docker logs "$api" 2>&1 | sed -n 's/^AUTHZ_CANDIDATE_READY \([0-9]*\)$/\1/p' | tail -1)"
  [[ -z "$port" ]] || break
  [[ "$(docker inspect "$api" --format '{{.State.Running}}')" == true ]]
  sleep 1
done
[[ "$port" =~ ^[0-9]+$ ]]
docker exec "$api" node -e '
  if (process.getuid() === 0) process.exit(1);
  const base = "http://127.0.0.1:" + process.argv[1];
  for (const [path, status] of [["/health/live",200],["/health/ready",200],["/v1/users/me",401]]) {
    const response = await fetch(base + path, {signal: AbortSignal.timeout(5000)});
    if (response.status !== status) throw new Error("Unexpected status for " + path);
    console.log(path, status);
  }
' "$port"
test -z "$(docker port "$api")"
docker stop -t 10 "$api" >/dev/null
test "$(docker inspect "$api" --format '{{.State.ExitCode}}')" = 0
echo AUTHZ_CANDIDATE_CONTAINER_SMOKE_PASS
