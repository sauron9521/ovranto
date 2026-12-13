#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
if [[ "$#" == 0 ]]; then
  cp "$root/runtime.Dockerfile" "$work/Dockerfile"
  docker build --platform linux/amd64 --iidfile "$work/image-id" "$work"
  image="$(cat "$work/image-id")"
elif [[ "$#" == 1 && "$1" =~ ^sha256:[a-f0-9]{64}$ ]]; then
  image="$1"
else
  echo 'Expected no arguments or an exact local image ID' >&2
  exit 1
fi
[[ "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")" == linux/amd64 ]]
install -m 0644 "$root/fixture.sh" "$work/fixture.sh"
docker run --rm --network none --read-only --user postgres \
  --cap-drop ALL --security-opt no-new-privileges \
  --memory 768m --cpus 2 --pids-limit 128 --shm-size 64m \
  --tmpfs /tmp:rw,nosuid,nodev,size=384m,mode=1777 \
  --tmpfs /repo:rw,nosuid,nodev,size=192m,mode=0700,uid=70,gid=70 \
  --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=8m,mode=0700,uid=70,gid=70 \
  --mount "type=bind,src=$work/fixture.sh,dst=/fixture.sh,readonly" \
  --entrypoint sh "$image" /fixture.sh

# Exercise the normal root-to-postgres transition separately from the nonroot PITR fixture.
install -m 0644 "$root/entrypoint-fixture.sh" "$work/entrypoint-fixture.sh"
docker run --rm --network none --read-only --user root \
  --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER \
  --cap-add SETUID --cap-add SETGID --security-opt no-new-privileges \
  --memory 768m --cpus 2 --pids-limit 128 --shm-size 64m \
  --tmpfs /tmp:rw,nosuid,nodev,size=64m,mode=1777 \
  --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=128m,mode=0700 \
  --tmpfs /run/postgresql:rw,nosuid,nodev,size=8m,mode=0775,uid=70,gid=70 \
  --mount "type=bind,src=$work/entrypoint-fixture.sh,dst=/entrypoint-fixture.sh,readonly" \
  --entrypoint sh "$image" /entrypoint-fixture.sh
